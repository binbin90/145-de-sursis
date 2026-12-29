const path = require('path');
const http = require('http');
const { randomUUID } = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const QUESTIONS = require('./questions.json');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const MIN_PLAYERS = 6;
const MAX_PLAYERS = 20;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const IDLE_CLEANUP_MS = 30 * 60 * 1000;
const HOST_TRANSFER_MS = 15 * 1000;

function safeObj(raw) {
  return raw && typeof raw === 'object' ? raw : {};
}

const DURATIONS = {
  MISSION_BRIEF: 4350,
  INTRO: 4400,
  OPENING: 20000,
  SHIELD_WINDOW: 15000,
  REWIND: 3000,
  DEBATE: 90000,
  DEBATE_SPECIAL5: 45000,
  VERDICT: 20000,
  RECAP: 4500,
  DUEL: 30000,
  DUEL_RECAP: 3000
};

const rooms = new Map();

app.use(express.static(path.join(__dirname, 'public')));

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function generateRoomCode() {
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
  } while (rooms.has(code));
  return code;
}

function cleanPseudo(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ').slice(0, 16);
}

function cleanCode(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}

function cleanSessionId(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, 64);
}

function clearRoomTimer(room) {
  if (room.timer) {
    clearTimeout(room.timer);
    room.timer = null;
  }
}

function clearIdleTimer(room) {
  if (room.idleTimer) {
    clearTimeout(room.idleTimer);
    room.idleTimer = null;
  }
}

function clearHostTransferTimer(room) {
  if (room.hostTransferTimer) {
    clearTimeout(room.hostTransferTimer);
    room.hostTransferTimer = null;
  }
}

function scheduleHostTransferIfNeeded(room) {
  const currentHost = room.players.find((p) => p.sessionId === room.hostSessionId);
  if (currentHost && currentHost.connected) {
    clearHostTransferTimer(room);
    return;
  }
  const hasConnectedCandidate = room.players.some((p) => p.connected && p.sessionId !== room.hostSessionId);
  if (!hasConnectedCandidate) {
    clearHostTransferTimer(room);
    return;
  }
  if (!room.hostTransferTimer) {
    room.hostTransferTimer = setTimeout(() => {
      room.hostTransferTimer = null;
      if (!rooms.has(room.code)) return;
      const hostNow = room.players.find((p) => p.sessionId === room.hostSessionId);
      if (hostNow && hostNow.connected) return;
      const nextHost = room.players.find((p) => p.connected && p.sessionId !== room.hostSessionId);
      if (!nextHost) return;
      room.hostSessionId = nextHost.sessionId;
      broadcastRoomState(room);
    }, HOST_TRANSFER_MS);
  }
}

function checkIdleCleanup(room) {
  const anyConnected = room.players.some((p) => p.connected);
  if (anyConnected) {
    clearIdleTimer(room);
    return;
  }
  clearHostTransferTimer(room);
  if (!room.idleTimer) {
    room.idleTimer = setTimeout(() => {
      if (!rooms.has(room.code)) return;
      if (!room.players.some((p) => p.connected)) {
        clearRoomTimer(room);
        clearHostTransferTimer(room);
        rooms.delete(room.code);
      }
    }, IDLE_CLEANUP_MS);
  }
}

function schedulePhase(room, ms, callback) {
  clearRoomTimer(room);
  room.phaseDuration = ms;
  room.endsAt = Date.now() + ms;
  room.timer = setTimeout(() => {
    room.timer = null;
    if (!rooms.has(room.code)) return;
    callback();
  }, ms);
}

function createEmptyStats() {
  return {
    shieldsSpentDef: 0,
    shieldsSpentInVoid: 0,
    shieldsSpentClue: 0,
    correctBets: 0,
    correctAccusations: 0,
    buzzCount: 0,
    survivedAsKiller: 0
  };
}

function findPlayerById(room, id) {
  return room.players.find((p) => p.id === id) || null;
}

function alivePlayers(room) {
  return room.players.filter((p) => p.alive);
}

function pickFromPool(allItems, usedSet, count) {
  const remaining = shuffle(allItems.filter((q) => !usedSet.has(q.id)));
  if (remaining.length >= count) {
    const chosen = remaining.slice(0, count);
    chosen.forEach((q) => usedSet.add(q.id));
    return chosen;
  }
  // Consommer d'abord les dernières questions inédites, puis renouveler sans doublon
  const kept = [...remaining];
  const keptIds = new Set(kept.map((q) => q.id));
  usedSet.clear();
  const refill = shuffle(allItems.filter((q) => !keptIds.has(q.id))).slice(0, count - kept.length);
  const chosen = [...kept, ...refill];
  chosen.forEach((q) => usedSet.add(q.id));
  return chosen;
}

function pickQuizQuestions(room) {
  if (!room.usedHorsIds) room.usedHorsIds = new Set();
  if (!room.usedDedIds) room.usedDedIds = new Set();

  const chosenHors = pickFromPool(QUESTIONS.horsDeduction, room.usedHorsIds, 4);
  const chosenDed = pickFromPool(QUESTIONS.deduction, room.usedDedIds, 4);

  room.quizHors = chosenHors;
  room.quizDed = chosenDed;
  room.quizAll = [...chosenHors, ...chosenDed];
}

function assignRoles(room, isSpecial5) {
  const alive = shuffle(alivePlayers(room));
  for (const p of room.players) {
    p.role = p.alive ? 'CIVIL' : 'SPECTATOR';
  }

  if (alive.length === 0) {
    return { killerId: null, compliceIds: [], detectiveIds: [] };
  }

  const killer = alive[0];
  killer.role = 'KILLER';

  const compliceIds = [];
  const detectiveIds = [];

  // Rôles spéciaux (Complices & Détectives) strictement interdits en dessous de 6 joueurs (5, 4, 3)
  if (!isSpecial5 && alive.length >= 6) {
    let wantComp = room.settings.complices;
    let wantDet = room.settings.detectifs;
    while (1 + wantComp + wantDet > alive.length - 1 && (wantComp > 0 || wantDet > 0)) {
      if (wantComp > wantDet && wantComp > 0) wantComp--;
      else if (wantDet > 0) wantDet--;
      else wantComp--;
    }

    let cursor = 1;
    for (let i = 0; i < wantComp; i++) {
      alive[cursor].role = 'COMPLICE';
      compliceIds.push(alive[cursor].id);
      cursor++;
    }
    for (let i = 0; i < wantDet; i++) {
      alive[cursor].role = 'DETECTIVE';
      detectiveIds.push(alive[cursor].id);
      cursor++;
    }
  }

  return { killerId: killer.id, compliceIds, detectiveIds };
}

function pickClueForKiller(room, killer, type) {
  const list = type === 'deduction' ? room.quizDed : room.quizHors;
  if (!killer.revealedClueIds) {
    killer.revealedClueIds = { horsDeduction: new Set(), deduction: new Set() };
  }
  const usedSet = type === 'deduction'
    ? killer.revealedClueIds.deduction
    : killer.revealedClueIds.horsDeduction;

  let candidates = list.filter((q) => !usedSet.has(q.id));
  if (candidates.length === 0) {
    candidates = list;
  }

  const picked = candidates[Math.floor(Math.random() * candidates.length)];
  usedSet.add(picked.id);
  return {
    id: picked.id,
    q: picked.q,
    answer: killer.answers[picked.id] || picked.options[0]
  };
}

function emitSfx(room, sfx) {
  io.to(room.code).emit('sfx', sfx);
}

function sendStateToPlayer(room, viewer) {
  if (!viewer.socketId) return;
  const targetSocket = io.sockets.sockets.get(viewer.socketId);
  if (targetSocket) {
    targetSocket.emit('room_state', buildStateForPlayer(room, viewer));
  }
}

function broadcastRoomState(room) {
  for (const player of room.players) {
    sendStateToPlayer(room, player);
  }
}

function broadcastToRevealedSpectators(room) {
  if (!room.settings.revealedSpectator) return;
  for (const player of room.players) {
    if (!player.alive) {
      sendStateToPlayer(room, player);
    }
  }
}

function startMissionBrief(room) {
  room.phase = 'MISSION_BRIEF';
  emitSfx(room, 'sweep');
  schedulePhase(room, DURATIONS.MISSION_BRIEF, () => {
    startRoleReveal(room, false, false);
  });
  broadcastRoomState(room);
}

function resetRoomToLobby(room) {
  clearRoomTimer(room);
  room.phase = 'LOBBY';
  room.endsAt = null;
  room.phaseDuration = null;
  room.roundNumber = 0;
  room.special5Played = false;
  room.pendingRound = null;
  room.roundData = null;
  room.duel = null;
  room.duelRecap = null;
  room.duelSummary = null;
  room.winnerIds = null;
  room.titles = null;
  for (const p of room.players) {
    p.shields = 1;
    p.alive = true;
    p.role = null;
    p.answers = {};
    p.quizDone = false;
    p.revealedClueIds = { horsDeduction: new Set(), deduction: new Set() };
    p.stats = createEmptyStats();
  }
  broadcastRoomState(room);
}

function startRoleReveal(room, isSpecial5, relanced = false) {
  clearRoomTimer(room);
  room.endsAt = null;
  room.phaseDuration = null;

  const roundNumber = (room.roundNumber || 0) + 1;
  room.roundNumber = roundNumber;

  const assigned = assignRoles(room, isSpecial5);
  room.pendingRound = {
    number: roundNumber,
    isSpecial5,
    relanced,
    killerId: assigned.killerId,
    compliceIds: assigned.compliceIds,
    detectiveIds: assigned.detectiveIds
  };

  room.phase = 'ROLE_REVEAL';
  emitSfx(room, 'sweep');
  broadcastRoomState(room);
}

function startIntro(room) {
  if (!room.pendingRound) return;
  room.phase = 'INTRO';
  emitSfx(room, 'intro');
  schedulePhase(room, DURATIONS.INTRO, () => {
    startOpening(room);
  });
  broadcastRoomState(room);
}

function startOpening(room) {
  const pending = room.pendingRound;
  if (!pending) return;
  room.pendingRound = null;

  room.roundData = {
    number: pending.number,
    isSpecial5: pending.isSpecial5,
    relanced: pending.relanced,
    killerId: pending.killerId,
    compliceIds: pending.compliceIds,
    detectiveIds: pending.detectiveIds,
    targetId: null,
    targetIds: [],
    openingChoices: {},
    detectiveScans: {},
    shieldChoices: {},
    shieldsUsedThisRound: [],
    targetBlocked: false,
    publicClue: null,
    irlClue: null,
    irlClueTriggered: false,
    irlClueViewers: [],
    verdictAccusation: null,
    secretBets: {},
    killerVerdictLocked: false,
    killerHuntAttempt: false,
    killerHuntTargetId: null,
    specialVotes: {},
    recap: null
  };

  room.phase = 'OPENING';
  schedulePhase(room, DURATIONS.OPENING, () => finishOpening(room));
  broadcastRoomState(room);
}

function finishOpening(room) {
  const rd = room.roundData;
  const alive = alivePlayers(room);

  if (rd.isSpecial5) {
    const valid = alive.filter((p) => p.id !== rd.killerId).map((p) => p.id);
    const chosen = Array.isArray(rd.targetIds)
      ? rd.targetIds.filter((id) => valid.includes(id))
      : [];
    const unique = [...new Set(chosen)];
    while (unique.length < 2 && unique.length < valid.length) {
      const remaining = valid.filter((id) => !unique.includes(id));
      unique.push(remaining[Math.floor(Math.random() * remaining.length)]);
    }
    rd.targetIds = unique.slice(0, 2);
    startDebate(room);
    return;
  }

  const validTargets = alive
    .filter((p) => p.id !== rd.killerId && !rd.compliceIds.includes(p.id))
    .map((p) => p.id);

  if (!rd.targetId || !validTargets.includes(rd.targetId)) {
    const fallbackPool = validTargets.length > 0
      ? validTargets
      : alive.filter((p) => p.id !== rd.killerId).map((p) => p.id);
    rd.targetId = fallbackPool[Math.floor(Math.random() * fallbackPool.length)];
  }

  room.phase = 'SHIELD_WINDOW';
  schedulePhase(room, DURATIONS.SHIELD_WINDOW, () => finishShieldWindow(room));
  broadcastRoomState(room);
}

function finishShieldWindow(room) {
  const rd = room.roundData;
  const alive = alivePlayers(room);
  rd.shieldsUsedThisRound = [];

  for (const p of alive) {
    if (rd.shieldChoices[p.id] === 'PROTECT' && p.shields >= 1) {
      p.shields -= 1;
      p.stats.shieldsSpentDef += 1;
      if (p.id !== rd.targetId) {
        p.stats.shieldsSpentInVoid += 1;
      }
      rd.shieldsUsedThisRound.push(p.id);
    }
  }

  if (rd.shieldsUsedThisRound.includes(rd.targetId)) {
    rd.targetBlocked = true;
    room.phase = 'REWIND';
    clearRoomTimer(room);
    room.endsAt = null;
    room.phaseDuration = null;
    emitSfx(room, 'shieldSaved');
    // Attend le clic de l'hôte (host_continue) pour redistribuer les rôles
    broadcastRoomState(room);
    return;
  }

  startDebate(room);
}

function startDebate(room) {
  const rd = room.roundData;
  if (!rd.isSpecial5) {
    const killer = findPlayerById(room, rd.killerId);
    if (killer) {
      rd.publicClue = pickClueForKiller(room, killer, 'horsDeduction');
    }
    emitSfx(room, 'sweep');
  } else {
    emitSfx(room, 'sweep');
  }

  const duration = rd.isSpecial5 ? DURATIONS.DEBATE_SPECIAL5 : DURATIONS.DEBATE;
  room.phase = 'DEBATE';
  schedulePhase(room, duration, () => startVerdict(room));
  broadcastRoomState(room);
}

function startVerdict(room) {
  room.phase = 'VERDICT';
  schedulePhase(room, DURATIONS.VERDICT, () => finishVerdict(room));
  broadcastRoomState(room);
}

function finishVerdict(room) {
  const rd = room.roundData;
  const aliveAtStart = alivePlayers(room);
  const toEliminate = new Set();
  const lines = [];
  const eliminatedDetails = [];
  const roleSnapshot = {};
  for (const p of aliveAtStart) roleSnapshot[p.id] = p.role || 'CIVIL';

  let title = '';
  let tagline = '';
  let doubleKO = false;
  let accusationCorrect = null;
  let killerReveal = null;
  let huntInfo = null;
  const betWinners = [];

  if (rd.isSpecial5) {
    const counts = {};
    for (const tid of rd.targetIds) counts[tid] = 0;

    // Tous les joueurs vivants votent (Tueur + 2 cibles inclus = 5 votes)
    for (const p of aliveAtStart) {
      const v = rd.specialVotes[p.id];
      if (v && counts[v] !== undefined) counts[v] += 1;
    }

    const [t1, t2] = rd.targetIds;
    const p1 = findPlayerById(room, t1);
    const p2 = findPlayerById(room, t2);
    let victimId;
    let tieNote = '';

    if (counts[t1] > counts[t2]) victimId = t1;
    else if (counts[t2] > counts[t1]) victimId = t2;
    else {
      victimId = Math.random() < 0.5 ? t1 : t2;
      tieNote = ' (égalité : départage aléatoire)';
    }

    const victim = findPlayerById(room, victimId);
    const otherId = victimId === t1 ? t2 : t1;
    toEliminate.add(victimId);
    title = 'MANCHE SPÉCIALE';
    tagline = tieNote ? 'Pile ou face fatal !' : 'La table a tranché sans pitié.';
    eliminatedDetails.push({
      id: victimId,
      pseudo: victim?.pseudo || '?',
      status: 'MORT',
      reason: `Vote majoritaire · ${counts[victimId]} voix contre ${counts[otherId]}${tieNote ? ' · égalité, départage aléatoire' : ''}`
    });
    killerReveal = {
      pseudo: findPlayerById(room, rd.killerId)?.pseudo || '?',
      complices: [],
      survived: true
    };
    lines.push(`${victim ? victim.pseudo : '?'} est éliminé.`);
    lines.push('Le Tueur survit.');
  } else {
    const killer = findPlayerById(room, rd.killerId);
    const target = findPlayerById(room, rd.targetId);

    accusationCorrect = rd.verdictAccusation === rd.killerId;

    const huntTriggered = Boolean(rd.killerHuntAttempt && rd.killerHuntTargetId);
    const huntSucceeded = huntTriggered && rd.detectiveIds.includes(rd.killerHuntTargetId);
    const huntFailed = huntTriggered && !huntSucceeded;

    const compNames = rd.compliceIds
      .map((id) => findPlayerById(room, id)?.pseudo)
      .filter(Boolean);

    if (accusationCorrect) {
      title = 'TUEUR DÉMASQUÉ';
      tagline = compNames.length ? 'Coup de filet : toute l’équipe tombe !' : 'En plein dans le mille.';
      toEliminate.add(rd.killerId);
      eliminatedDetails.push({
        id: rd.killerId,
        pseudo: killer?.pseudo || '?',
        status: 'MORT',
        reason: `Tueur · Démasqué par ${target?.pseudo || 'la Cible'}`
      });
      for (const cid of rd.compliceIds) {
        toEliminate.add(cid);
        eliminatedDetails.push({
          id: cid,
          pseudo: findPlayerById(room, cid)?.pseudo || '?',
          status: 'MORT',
          reason: 'Complice · Entraîné dans la chute du Tueur'
        });
      }

      if (target) {
        target.shields = Math.min(3, target.shields + 1);
        target.stats.correctAccusations += 1;
      }

      const compSuffix = compNames.length > 0 ? ` (et ${compNames.join(', ')})` : '';
      lines.push(`${target?.pseudo || 'La Cible'} accuse juste ${killer?.pseudo || 'le Tueur'}${compSuffix} !`);
      lines.push(`${target?.pseudo || 'La Cible'} gagne +1 Bouclier.`);
    } else {
      title = 'VICTIME DU BLUFF';
      tagline = 'Le Tueur a joué avec vos nerfs.';
      toEliminate.add(rd.targetId);
      const accusedPseudo = rd.verdictAccusation
        ? (findPlayerById(room, rd.verdictAccusation)?.pseudo || '?')
        : 'personne';
      eliminatedDetails.push({
        id: rd.targetId,
        pseudo: target?.pseudo || '?',
        status: 'MORT',
        reason: `A accusé ${accusedPseudo}`
      });
      lines.push(`${target?.pseudo || 'La Cible'} a accusé ${accusedPseudo}. Éliminé !`);

      // Le Tueur ne gagne pas de bouclier en survivant (stat conservée pour le titre de fin)
      if (killer && !huntFailed) {
        killer.stats.survivedAsKiller += 1;
      }
    }

    for (const p of aliveAtStart) {
      const isExcluded =
        p.id === rd.killerId ||
        p.id === rd.targetId ||
        rd.compliceIds.includes(p.id);
      if (isExcluded) continue;

      if (rd.secretBets[p.id] === rd.killerId) {
        p.shields = Math.min(3, p.shields + 1);
        p.stats.correctBets += 1;
        betWinners.push(p.pseudo);
      }
    }

    if (betWinners.length > 0) {
      lines.push('Des paris secrets ont été validés en toute discrétion.');
    } else {
      lines.push('Aucun Pari Secret juste sur cette manche.');
    }

    if (huntTriggered) {
      const hunted = findPlayerById(room, rd.killerHuntTargetId);
      if (huntSucceeded) {
        toEliminate.add(rd.killerHuntTargetId);
        // Déduplication si le Détective était aussi la Cible éliminée par mauvaise accusation
        const existingElim = eliminatedDetails.find((e) => e.id === rd.killerHuntTargetId);
        if (existingElim) {
          existingElim.reason = `${existingElim.reason} · Le Tueur a débusqué le Détective.`;
        } else {
          eliminatedDetails.push({
            id: rd.killerHuntTargetId,
            pseudo: hunted?.pseudo || '?',
            status: 'MORT',
            reason: 'Le Tueur a débusqué le Détective.'
          });
        }
        lines.push(`Le Tueur a débusqué le Détective (${hunted?.pseudo || '?'}).`);
        if (accusationCorrect) {
          doubleKO = true;
          title = 'DOUBLE KO';
          tagline = 'Tout le monde dégaine, personne n’en sort indemne.';
        } else {
          tagline = 'Sniper froid : le Détective tombe aussi.';
        }
      } else {
        toEliminate.add(rd.killerId);
        if (!accusationCorrect) {
          const existingKillerElim = eliminatedDetails.find((e) => e.id === rd.killerId);
          if (existingKillerElim) {
            existingKillerElim.reason = `${existingKillerElim.reason} · Chasse ratée sur ${hunted?.pseudo || '?'}.`;
          } else {
            eliminatedDetails.push({
              id: rd.killerId,
              pseudo: killer?.pseudo || '?',
              status: 'MORT',
              reason: `Tueur · Chasse ratée sur ${hunted?.pseudo || '?'}.`
            });
          }
          title = 'DOUBLE ÉLIMINATION';
          tagline = 'Le karma vient de frapper très fort.';
        } else {
          // Le Tueur est déjà éliminé par l'accusation juste : on garde une note discrète uniquement en échec
          huntInfo = {
            success: false,
            killerPseudo: killer?.pseudo || '?',
            targetPseudo: hunted?.pseudo || '?'
          };
        }
        lines.push(`Chasse ratée sur ${hunted?.pseudo || '?'} : ${killer?.pseudo || 'le Tueur'} est éliminé (0 Bouclier gagné).`);
      }
    }

    killerReveal = {
      pseudo: killer?.pseudo || '?',
      complices: compNames,
      survived: !toEliminate.has(rd.killerId)
    };
  }

  for (const id of toEliminate) {
    const p = findPlayerById(room, id);
    if (p) {
      p.alive = false;
      p.role = 'SPECTATOR';
    }
  }

  const remainingCount = alivePlayers(room).length;
  const nextIsEnd = remainingCount <= 2;
  const nextIsSpecial5 = remainingCount === 5 && room.settings.special5Enabled && !room.special5Played;
  const nextLabel = nextIsEnd
    ? 'Voir le classement final'
    : (nextIsSpecial5 ? 'Ouvrir la manche spéciale' : 'Manche suivante');

  rd.recap = {
    title,
    tagline,
    doubleKO,
    lines,
    eliminatedDetails,
    killerReveal,
    hasBetWinners: betWinners.length > 0,
    huntInfo,
    remainingCount,
    nextLabel,
    eliminatedIds: [...toEliminate],
    killerId: rd.killerId,
    compliceIds: rd.compliceIds,
    targetId: rd.targetId,
    accusationCorrect,
    isSpecial5: rd.isSpecial5
  };

  room.phase = 'RECAP';
  clearRoomTimer(room);
  room.endsAt = null;
  room.phaseDuration = null;
  emitSfx(room, 'kick');
  // Attend le clic de l'hôte (host_continue) pour passer à la suite
  broadcastRoomState(room);
}

function afterRecap(room) {
  const remaining = alivePlayers(room).length;
  // On continue à 4 et à 3 joueurs ; fin de partie à 2 survivants (ou moins)
  if (remaining <= 2) {
    startEndGame(room);
  } else if (remaining === 5 && room.settings.special5Enabled && !room.special5Played) {
    room.special5Played = true;
    startRoleReveal(room, true, false);
  } else {
    startRoleReveal(room, false, false);
  }
}

function startEndGame(room) {
  const alive = alivePlayers(room);
  const pool = alive.length > 0 ? alive : room.players;
  const maxShields = Math.max(...pool.map((p) => p.shields));
  const leaders = pool.filter((p) => p.shields === maxShields);

  if (leaders.length === 1) {
    finishGame(room, [leaders[0].id], null);
    return;
  }

  room.duelUsedIds = new Set();
  startDuel(room, leaders.map((p) => p.id), 1);
}

function startDuel(room, playerIds, roundNum) {
  if (!room.duelUsedIds) room.duelUsedIds = new Set();

  // Prioriser les questions qui n'ont été révélées comme indice sur aucun des duellistes
  const revealedOnDuelists = new Set();
  for (const pid of playerIds) {
    const dp = findPlayerById(room, pid);
    if (!dp || !dp.revealedClueIds) continue;
    dp.revealedClueIds.horsDeduction.forEach((id) => revealedOnDuelists.add(id));
    dp.revealedClueIds.deduction.forEach((id) => revealedOnDuelists.add(id));
  }

  let unusedInDuel = room.quizAll.filter((q) => !room.duelUsedIds.has(q.id));
  if (unusedInDuel.length === 0) {
    room.duelUsedIds.clear();
    unusedInDuel = room.quizAll;
  }

  const unrevealedCandidates = unusedInDuel.filter((q) => !revealedOnDuelists.has(q.id));
  const candidates = unrevealedCandidates.length > 0 ? unrevealedCandidates : unusedInDuel;

  const question = candidates[Math.floor(Math.random() * candidates.length)];
  room.duelUsedIds.add(question.id);

  const targetMap = {};
  for (let i = 0; i < playerIds.length; i++) {
    targetMap[playerIds[i]] = playerIds[(i + 1) % playerIds.length];
  }

  room.duel = {
    roundNum,
    playerIds,
    targetMap,
    question: { id: question.id, q: question.q, options: question.options },
    answers: {},
    times: {},
    startedAt: Date.now()
  };

  room.phase = 'DUEL';
  emitSfx(room, 'kick');
  schedulePhase(room, DURATIONS.DUEL, () => finishDuel(room));
  broadcastRoomState(room);
}

function finishDuel(room) {
  const duel = room.duel;
  if (!duel) return;

  const results = duel.playerIds.map((pid) => {
    const p = findPlayerById(room, pid);
    const target = findPlayerById(room, duel.targetMap[pid]);
    const guess = duel.answers[pid] || null;
    const expected = target ? target.answers[duel.question.id] : null;
    const correct = guess !== null && guess === expected;
    const elapsed = duel.times[pid] ? duel.times[pid] - duel.startedAt : 999999;
    return {
      pid,
      pseudo: p?.pseudo || '?',
      targetPseudo: target?.pseudo || '?',
      guess,
      expected,
      correct,
      elapsed
    };
  });

  const correctOnes = results.filter((r) => r.correct).sort((a, b) => a.elapsed - b.elapsed);

  if (correctOnes.length === 1) {
    finishGame(room, [correctOnes[0].pid], {
      question: duel.question.q,
      results,
      reason: 'Bonne réponse en duel'
    });
    return;
  }

  if (correctOnes.length >= 2) {
    finishGame(room, [correctOnes[0].pid], {
      question: duel.question.q,
      results,
      reason: `Départage au chrono (${(correctOnes[0].elapsed / 1000).toFixed(2)} s)`
    });
    return;
  }

  if (duel.roundNum < 3) {
    room.duelRecap = {
      roundNum: duel.roundNum,
      question: duel.question.q,
      results
    };
    room.phase = 'DUEL_RECAP';
    clearRoomTimer(room);
    room.endsAt = null;
    room.phaseDuration = null;
    emitSfx(room, 'kick');
    // Attend le clic de l'hôte (host_continue) pour lancer la question suivante
    broadcastRoomState(room);
    return;
  }

  const anyAnswered = results.some((r) => r.elapsed < 999999);
  const winner = anyAnswered
    ? [...results].sort((a, b) => a.elapsed - b.elapsed)[0]
    : results[Math.floor(Math.random() * results.length)];

  finishGame(room, [winner.pid], {
    question: duel.question.q,
    results,
    reason: anyAnswered ? 'Aucun sans-faute : plus rapide retenu' : 'Aucune réponse : départage aléatoire'
  });
}

function computeTitles(room) {
  const titles = [];
  const pickTop = (label, field) => {
    const sorted = [...room.players]
      .filter((p) => p.stats[field] > 0)
      .sort((a, b) => b.stats[field] - a.stats[field]);
    if (sorted.length > 0) {
      titles.push({ label, pseudo: sorted[0].pseudo, value: sorted[0].stats[field] });
    }
  };

  pickTop('Bouclier dans le vent', 'shieldsSpentInVoid');
  pickTop('Mentaliste de soirée', 'correctBets');
  pickTop('Œil de lynx', 'correctAccusations');
  pickTop('Gâchette facile (buzzer)', 'buzzCount');
  pickTop('Tueur fantôme', 'survivedAsKiller');
  pickTop('Parano professionnel', 'shieldsSpentClue');

  return titles;
}

function finishGame(room, winnerIds, duelSummary) {
  clearRoomTimer(room);
  room.endsAt = null;
  room.phaseDuration = null;
  room.phase = 'FINISHED';
  room.winnerIds = winnerIds;
  room.duelSummary = duelSummary;
  room.titles = computeTitles(room);
  emitSfx(room, 'victory');
  broadcastRoomState(room);
}

function buildSpectatorIntel(room) {
  const rd = room.roundData;
  const pending = room.pendingRound;
  const intel = {
    roles: room.players
      .filter((p) => p.role && p.role !== 'SPECTATOR')
      .map((p) => ({ id: p.id, pseudo: p.pseudo, role: p.role, alive: p.alive }))
  };

  if (room.phase === 'ROLE_REVEAL' && pending) {
    intel.isSpecial5 = pending.isSpecial5;
    intel.roundNumber = pending.number;
    return intel;
  }

  if (room.phase === 'DUEL' || room.phase === 'DUEL_RECAP') {
    return intel;
  }

  if (!rd) return intel;

  intel.isSpecial5 = rd.isSpecial5;
  intel.targetId = rd.targetId;
  intel.targetIds = rd.targetIds;
  intel.publicClue = rd.publicClue;
  intel.irlClue = rd.irlClue;
  intel.irlClueTriggered = rd.irlClueTriggered;
  intel.shieldsUsed = rd.shieldsUsedThisRound.map((id) => findPlayerById(room, id)?.pseudo).filter(Boolean);

  intel.openingActions = Object.entries(rd.openingChoices).map(([pid, tid]) => ({
    from: findPlayerById(room, pid)?.pseudo || '?',
    to: findPlayerById(room, tid)?.pseudo || '?',
    role: findPlayerById(room, pid)?.role || 'CIVIL',
    scan: rd.detectiveScans[pid] ? `${rd.detectiveScans[pid].pseudo} (${rd.detectiveScans[pid].role})` : null
  }));

  intel.shieldActions = Object.entries(rd.shieldChoices).map(([pid, choice]) => ({
    pseudo: findPlayerById(room, pid)?.pseudo || '?',
    choice
  }));

  intel.verdictAccusation = rd.verdictAccusation && rd.targetId
    ? {
        from: findPlayerById(room, rd.targetId)?.pseudo || '?',
        to: findPlayerById(room, rd.verdictAccusation)?.pseudo || '?'
      }
    : null;

  intel.bets = Object.entries(rd.secretBets).map(([pid, tid]) => ({
    from: findPlayerById(room, pid)?.pseudo || '?',
    to: findPlayerById(room, tid)?.pseudo || '?'
  }));

  intel.specialVotes = Object.entries(rd.specialVotes).map(([pid, tid]) => ({
    from: findPlayerById(room, pid)?.pseudo || '?',
    to: findPlayerById(room, tid)?.pseudo || '?'
  }));

  intel.killerHunt = rd.killerHuntAttempt && rd.killerHuntTargetId
    ? {
        killerPseudo: findPlayerById(room, rd.killerId)?.pseudo || '?',
        targetPseudo: findPlayerById(room, rd.killerHuntTargetId)?.pseudo || '?'
      }
    : null;

  return intel;
}

function buildStateForPlayer(room, viewer) {
  const rd = room.roundData;
  const pending = room.pendingRound;
  const isRevealedSpec = !viewer.alive
    && room.settings.revealedSpectator
    && !['LOBBY', 'QUESTIONNAIRE', 'FINISHED'].includes(room.phase);

    const hostPlayer = room.players.find((p) => p.sessionId === room.hostSessionId);
    const base = {
    code: room.code,
    phase: room.phase,
    serverTime: Date.now(),
    endsAt: room.endsAt || null,
    phaseDuration: room.phaseDuration || null,
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    hostConnected: Boolean(hostPlayer && hostPlayer.connected),
    settings: { ...room.settings },
    questionCount: QUESTIONS.horsDeduction.length + QUESTIONS.deduction.length,
    me: {
      id: viewer.id,
      pseudo: viewer.pseudo,
      isHost: viewer.sessionId === room.hostSessionId,
      shields: viewer.shields,
      alive: viewer.alive,
      role: ['LOBBY', 'QUESTIONNAIRE'].includes(room.phase) ? null : viewer.role
    },
    players: room.players.map((p) => ({
      id: p.id,
      pseudo: p.pseudo,
      isHost: p.sessionId === room.hostSessionId,
      connected: p.connected,
      // Boucliers secrets pour les autres joueurs pendant la partie (visibles uniquement dans le classement final)
      shields: p.id === viewer.id || room.phase === 'FINISHED' ? p.shields : undefined,
      alive: p.alive,
      quizDone: room.phase === 'QUESTIONNAIRE' ? Boolean(p.quizDone) : undefined
    }))
  };

  if (room.phase === 'QUESTIONNAIRE') {
    base.quiz = {
      questions: room.quizAll.map((q) => ({ id: q.id, q: q.q, options: q.options })),
      submitted: Boolean(viewer.quizDone),
      doneCount: room.players.filter((p) => p.quizDone).length,
      totalCount: room.players.length
    };
  }

  if (isRevealedSpec) {
    base.spectatorIntel = buildSpectatorIntel(room);
  }

  if (room.phase === 'ROLE_REVEAL' && pending) {
    base.roundNumber = pending.number;
    base.isSpecial5 = pending.isSpecial5;
    base.relanced = pending.relanced;
    base.roleReveal = {
      myRole: viewer.alive ? viewer.role : 'SPECTATOR',
      killerId: viewer.role === 'COMPLICE' ? pending.killerId : null,
      compliceIds: viewer.role === 'KILLER' || viewer.role === 'COMPLICE' ? pending.compliceIds : [],
      isSpecial5: pending.isSpecial5,
      relanced: pending.relanced,
      roundNumber: pending.number
    };
  }

  if (room.phase === 'INTRO' && pending) {
    base.roundNumber = pending.number;
    base.isSpecial5 = pending.isSpecial5;
    base.relanced = pending.relanced;
  }

  if (rd && ['OPENING', 'SHIELD_WINDOW', 'REWIND', 'DEBATE', 'VERDICT', 'RECAP'].includes(room.phase)) {
    base.roundNumber = rd.number;
    base.isSpecial5 = rd.isSpecial5;
    base.relanced = rd.relanced;

    if (room.phase === 'OPENING') {
      base.opening = {
        myRole: viewer.alive ? viewer.role : 'SPECTATOR',
        myChoice: rd.openingChoices[viewer.id] || null,
        myTargets: viewer.id === rd.killerId && rd.isSpecial5 ? rd.targetIds : [],
        locked: Boolean(
          viewer.id === rd.killerId
            ? (rd.isSpecial5 ? rd.targetIds.length === 2 : rd.targetId)
            : rd.openingChoices[viewer.id]
        ),
        killerId: viewer.role === 'COMPLICE' ? rd.killerId : null,
        compliceIds: viewer.role === 'KILLER' || viewer.role === 'COMPLICE' ? rd.compliceIds : [],
        myScan: viewer.role === 'DETECTIVE' ? (rd.detectiveScans[viewer.id] || null) : null
      };
    }

    if (room.phase === 'SHIELD_WINDOW') {
      base.shieldWindow = {
        myChoice: rd.shieldChoices[viewer.id] || null
      };
    }

    if (room.phase === 'REWIND') {
      base.rewind = {
        shieldsUsed: rd.shieldsUsedThisRound,
        targetId: rd.targetId
      };
    }

    if (room.phase === 'DEBATE') {
      const hasSeenIrl = rd.irlClueViewers.includes(viewer.id);
      // Nombre anonyme de joueurs (hors Tueur et Détectives) ayant "souhaité voir mourir" la Cible
      const deathWishesCount = !rd.isSpecial5 && rd.targetId
        ? Object.entries(rd.openingChoices).filter(([pid, tid]) =>
            pid !== rd.killerId && !rd.detectiveIds.includes(pid) && tid === rd.targetId
          ).length
        : 0;
      base.debate = {
        isSpecial5: rd.isSpecial5,
        targetId: rd.targetId,
        targetIds: rd.targetIds,
        shieldsUsed: rd.shieldsUsedThisRound,
        publicClue: rd.publicClue,
        irlClueTriggered: rd.irlClueTriggered,
        irlClue: hasSeenIrl || isRevealedSpec ? rd.irlClue : null,
        hasSeenIrlClue: hasSeenIrl,
        canTriggerIrl: !rd.isSpecial5 && viewer.alive && viewer.id === rd.targetId && !rd.irlClueTriggered && viewer.shields >= 1,
        canBuyIrl: !rd.isSpecial5 && viewer.alive && viewer.id !== rd.targetId && rd.irlClueTriggered && !hasSeenIrl && viewer.shields >= 1,
        isTarget: viewer.alive && viewer.id === rd.targetId,
        deathWishesCount
      };
    }

    if (room.phase === 'VERDICT') {
      const isKiller = viewer.alive && viewer.id === rd.killerId;
      const isComplice = viewer.alive && rd.compliceIds.includes(viewer.id);
      const isTarget = viewer.alive && viewer.id === rd.targetId;
      const hasSeenIrl = rd.irlClueViewers.includes(viewer.id);

      let verdictRole = 'SPECTATOR';
      if (rd.isSpecial5) {
        // Tous les joueurs vivants votent (Tueur + 2 cibles inclus)
        verdictRole = viewer.alive ? 'SPECIAL_VOTER' : 'SPECTATOR';
      } else if (isTarget) verdictRole = 'TARGET';
      else if (isKiller) verdictRole = 'KILLER';
      else if (isComplice) verdictRole = 'COMPLICE';
      else if (viewer.alive) verdictRole = 'BETTOR';

      const myChoice = rd.isSpecial5
        ? (rd.specialVotes[viewer.id] || null)
        : isTarget
          ? rd.verdictAccusation
          : isKiller
            ? (rd.killerHuntAttempt ? rd.killerHuntTargetId : (rd.killerVerdictLocked ? 'NONE' : null))
            : (rd.secretBets[viewer.id] || null);

      const isLocked = rd.isSpecial5
        ? Boolean(rd.specialVotes[viewer.id])
        : isTarget
          ? Boolean(rd.verdictAccusation)
          : isKiller
            ? Boolean(rd.killerVerdictLocked)
            : Boolean(rd.secretBets[viewer.id]);

      base.verdict = {
        isSpecial5: rd.isSpecial5,
        verdictRole,
        targetId: rd.targetId,
        targetIds: rd.targetIds,
        publicClue: rd.publicClue,
        irlClue: hasSeenIrl || isRevealedSpec ? rd.irlClue : null,
        hasSeenIrlClue: hasSeenIrl,
        locked: isLocked,
        myChoice,
        hasDetectives: rd.detectiveIds.length > 0,
        killerHunt: isKiller && !rd.isSpecial5
          ? { attempt: rd.killerHuntAttempt, targetId: rd.killerHuntTargetId }
          : null
      };
    }

    if (room.phase === 'RECAP') {
      base.recap = rd.recap;
    }
  }

  if (room.phase === 'DUEL' && room.duel) {
    const isDuelist = room.duel.playerIds.includes(viewer.id);
    const targetId = isDuelist ? room.duel.targetMap[viewer.id] : null;
    base.duel = {
      roundNum: room.duel.roundNum,
      playerIds: room.duel.playerIds,
      question: room.duel.question,
      isDuelist,
      targetPseudo: targetId ? (findPlayerById(room, targetId)?.pseudo || '?') : null,
      locked: Boolean(room.duel.answers[viewer.id]),
      myAnswer: room.duel.answers[viewer.id] || null
    };
  }

  if (room.phase === 'DUEL_RECAP' && room.duelRecap) {
    base.duelRecap = room.duelRecap;
  }

  if (room.phase === 'FINISHED') {
    base.finished = {
      winnerIds: room.winnerIds || [],
      duelSummary: room.duelSummary || null,
      titles: room.titles || [],
      ranking: [...room.players]
        .sort((a, b) => (b.alive - a.alive) || (b.shields - a.shields))
        .map((p) => ({ id: p.id, pseudo: p.pseudo, alive: p.alive, shields: p.shields }))
    };
  }

  return base;
}

function removePlayerFromRoom(room, player) {
  const index = room.players.findIndex((p) => p.id === player.id);
  if (index === -1) return;

  const removedSocket = player.socketId ? io.sockets.sockets.get(player.socketId) : null;
  if (removedSocket) {
    removedSocket.leave(room.code);
    removedSocket.data.roomCode = null;
    removedSocket.emit('kicked');
  }

  room.players.splice(index, 1);

  if (room.players.length === 0) {
    clearRoomTimer(room);
    clearIdleTimer(room);
    clearHostTransferTimer(room);
    rooms.delete(room.code);
    return;
  }

  if (room.hostSessionId === player.sessionId) {
    const nextHost = room.players.find((p) => p.connected) || room.players[0];
    room.hostSessionId = nextHost.sessionId;
    clearHostTransferTimer(room);
  }

  if (room.phase === 'QUESTIONNAIRE' && room.players.length >= 2 && room.players.every((p) => p.quizDone)) {
    startMissionBrief(room);
    return;
  }

  broadcastRoomState(room);
  checkIdleCleanup(room);
}

function detachCurrentRoom(socket) {
  const oldCode = socket.data.roomCode;
  const oldSession = socket.data.sessionId;
  if (!oldCode || !oldSession) return;

  const oldRoom = rooms.get(oldCode);
  socket.leave(oldCode);
  socket.data.roomCode = null;

  if (!oldRoom) return;

  if (oldRoom.phase === 'LOBBY') {
    const p = oldRoom.players.find((pl) => pl.sessionId === oldSession);
    if (p) removePlayerFromRoom(oldRoom, p);
  } else {
    const p = oldRoom.players.find((pl) => pl.sessionId === oldSession);
    if (p) {
      p.connected = false;
      p.socketId = null;
      broadcastRoomState(oldRoom);
      scheduleHostTransferIfNeeded(oldRoom);
      checkIdleCleanup(oldRoom);
    }
  }
}

function getContext(socket) {
  const room = rooms.get(socket.data.roomCode);
  if (!room) return {};
  const player = room.players.find((p) => p.sessionId === socket.data.sessionId);
  return { room, player };
}

io.on('connection', (socket) => {
  socket.on('create_room', (raw) => {
    const payload = safeObj(raw);
    const sessionId = cleanSessionId(payload.sessionId);
    const pseudo = cleanPseudo(payload.pseudo);
    if (!sessionId || pseudo.length < 2) {
      socket.emit('error_msg', 'Choisis un pseudo de 2 caractères minimum.');
      return;
    }

    detachCurrentRoom(socket);

    const code = generateRoomCode();
    const player = {
      id: randomUUID(),
      sessionId,
      socketId: socket.id,
      pseudo,
      connected: true,
      shields: 1,
      alive: true,
      role: null,
      answers: {},
      quizDone: false,
      revealedClueIds: { horsDeduction: new Set(), deduction: new Set() },
      stats: createEmptyStats()
    };

    const room = {
      code,
      hostSessionId: sessionId,
      phase: 'LOBBY',
      endsAt: null,
      phaseDuration: null,
      timer: null,
      idleTimer: null,
      hostTransferTimer: null,
      roundNumber: 0,
      special5Played: false,
      settings: {
        complices: 1,
        detectifs: 1,
        revealedSpectator: true,
        special5Enabled: true
      },
      players: [player],
      usedHorsIds: new Set(),
      usedDedIds: new Set()
    };

    rooms.set(code, room);
    socket.data.roomCode = code;
    socket.data.sessionId = sessionId;
    socket.join(code);
    broadcastRoomState(room);
  });

  socket.on('join_room', (raw) => {
    const payload = safeObj(raw);
    const sessionId = cleanSessionId(payload.sessionId);
    const pseudo = cleanPseudo(payload.pseudo);
    const code = cleanCode(payload.code);

    if (!sessionId || pseudo.length < 2) {
      socket.emit('error_msg', 'Choisis un pseudo de 2 caractères minimum.');
      return;
    }

    const room = rooms.get(code);
    if (!room) {
      socket.emit('error_msg', `Salle « ${code || '?'} » introuvable.`);
      return;
    }

    const existing = room.players.find((p) => p.sessionId === sessionId);
    if (existing) {
      existing.socketId = socket.id;
      existing.connected = true;
      if (room.phase === 'LOBBY') existing.pseudo = pseudo;
      clearIdleTimer(room);
      if (existing.sessionId === room.hostSessionId) clearHostTransferTimer(room);
      socket.data.roomCode = code;
      socket.data.sessionId = sessionId;
      socket.join(code);
      broadcastRoomState(room);
      return;
    }

    if (room.phase !== 'LOBBY') {
      socket.emit('error_msg', 'Cette partie a déjà commencé.');
      return;
    }

    if (room.players.length >= MAX_PLAYERS) {
      socket.emit('error_msg', 'Salle complète · 20 joueurs maximum.');
      return;
    }

    if (room.players.some((p) => p.pseudo.toLowerCase() === pseudo.toLowerCase())) {
      socket.emit('error_msg', 'Ce pseudo est déjà pris dans cette salle.');
      return;
    }

    detachCurrentRoom(socket);

    const player = {
      id: randomUUID(),
      sessionId,
      socketId: socket.id,
      pseudo,
      connected: true,
      shields: 1,
      alive: true,
      role: null,
      answers: {},
      quizDone: false,
      revealedClueIds: { horsDeduction: new Set(), deduction: new Set() },
      stats: createEmptyStats()
    };

    room.players.push(player);
    clearIdleTimer(room);
    socket.data.roomCode = code;
    socket.data.sessionId = sessionId;
    socket.join(code);
    broadcastRoomState(room);
  });

  socket.on('try_reconnect', (raw) => {
    const payload = safeObj(raw);
    const sessionId = cleanSessionId(payload.sessionId);
    const code = cleanCode(payload.code);
    const room = rooms.get(code);
    if (!room || !sessionId) {
      socket.emit('session_expired');
      return;
    }
    const player = room.players.find((p) => p.sessionId === sessionId);
    if (!player) {
      socket.emit('session_expired');
      return;
    }
    player.socketId = socket.id;
    player.connected = true;
    clearIdleTimer(room);
    if (player.sessionId === room.hostSessionId) clearHostTransferTimer(room);
    socket.data.roomCode = code;
    socket.data.sessionId = sessionId;
    socket.join(code);
    broadcastRoomState(room);
  });

  socket.on('claim_host', () => {
    const { room, player } = getContext(socket);
    if (!room || !player) return;
    const currentHost = room.players.find((p) => p.sessionId === room.hostSessionId);
    if (currentHost && currentHost.connected) return;
    room.hostSessionId = player.sessionId;
    clearHostTransferTimer(room);
    broadcastRoomState(room);
  });

  socket.on('update_settings', (raw) => {
    const payload = safeObj(raw);
    const { room } = getContext(socket);
    if (!room || room.phase !== 'LOBBY') return;
    if (room.hostSessionId !== socket.data.sessionId) return;

    if (Number.isInteger(payload.complices)) {
      room.settings.complices = Math.max(0, Math.min(5, payload.complices));
    }
    if (Number.isInteger(payload.detectifs)) {
      room.settings.detectifs = Math.max(0, Math.min(5, payload.detectifs));
    }
    if (typeof payload.revealedSpectator === 'boolean') {
      room.settings.revealedSpectator = payload.revealedSpectator;
    }
    if (typeof payload.special5Enabled === 'boolean') {
      room.settings.special5Enabled = payload.special5Enabled;
    }
    broadcastRoomState(room);
  });

  socket.on('kick_player', (raw) => {
    const payload = safeObj(raw);
    const { room, player: host } = getContext(socket);
    if (!room || !host) return;
    if (room.hostSessionId !== socket.data.sessionId) return;
    if (!['LOBBY', 'QUESTIONNAIRE'].includes(room.phase)) return;

    const target = findPlayerById(room, payload.playerId);
    if (!target || target.id === host.id) return;

    // En QUESTIONNAIRE, l'hôte ne peut retirer que les joueurs hors ligne
    if (room.phase === 'QUESTIONNAIRE' && target.connected) {
      socket.emit('error_msg', 'Seuls les joueurs hors ligne peuvent être retirés pendant le questionnaire.');
      return;
    }

    removePlayerFromRoom(room, target);
  });

  socket.on('start_game', () => {
    const { room } = getContext(socket);
    if (!room || room.phase !== 'LOBBY') return;
    if (room.hostSessionId !== socket.data.sessionId) return;

    if (room.players.length < MIN_PLAYERS) {
      socket.emit('error_msg', `Il faut au moins ${MIN_PLAYERS} joueurs pour lancer.`);
      return;
    }

    const specialCount = 1 + room.settings.complices + room.settings.detectifs;
    if (specialCount > room.players.length - 1) {
      socket.emit('error_msg', 'Trop de rôles spéciaux (il faut au moins 1 civil).');
      return;
    }

    for (const p of room.players) {
      p.shields = 1;
      p.alive = true;
      p.role = null;
      p.answers = {};
      p.quizDone = false;
      p.revealedClueIds = { horsDeduction: new Set(), deduction: new Set() };
      p.stats = createEmptyStats();
    }

    room.roundNumber = 0;
    room.special5Played = false;
    room.pendingRound = null;
    room.roundData = null;
    room.duel = null;
    room.duelRecap = null;
    room.duelSummary = null;
    room.winnerIds = null;
    room.titles = null;

    pickQuizQuestions(room);
    room.phase = 'QUESTIONNAIRE';
    room.endsAt = null;
    room.phaseDuration = null;
    broadcastRoomState(room);
  });

  socket.on('submit_quiz', (raw) => {
    const payload = safeObj(raw);
    const { room, player } = getContext(socket);
    if (!room || !player || room.phase !== 'QUESTIONNAIRE' || player.quizDone) return;

    const answers = safeObj(payload.answers);
    for (const q of room.quizAll) {
      if (!q.options.includes(answers[q.id])) {
        socket.emit('error_msg', 'Réponds à toutes les questions.');
        return;
      }
      player.answers[q.id] = answers[q.id];
    }

    player.quizDone = true;

    if (room.players.every((p) => p.quizDone)) {
      startMissionBrief(room);
    } else {
      broadcastRoomState(room);
    }
  });

  socket.on('start_round', () => {
    const { room } = getContext(socket);
    if (!room || room.phase !== 'ROLE_REVEAL') return;
    if (room.hostSessionId !== socket.data.sessionId) return;
    startIntro(room);
  });

  socket.on('host_continue', () => {
    const { room } = getContext(socket);
    if (!room) return;
    if (room.hostSessionId !== socket.data.sessionId) return;

    if (room.phase === 'REWIND') {
      startRoleReveal(room, false, true);
    } else if (room.phase === 'RECAP') {
      afterRecap(room);
    } else if (room.phase === 'DUEL_RECAP' && room.duel) {
      startDuel(room, room.duel.playerIds, room.duel.roundNum + 1);
    }
  });

  socket.on('opening_lock', (raw) => {
    const payload = safeObj(raw);
    const { room, player } = getContext(socket);
    if (!room || !player || !player.alive || room.phase !== 'OPENING') return;
    const rd = room.roundData;

    if (player.id === rd.killerId) {
      if (rd.isSpecial5) {
        if (rd.targetIds.length === 2) return;
        const ids = Array.isArray(payload.targetIds) ? [...new Set(payload.targetIds)] : [];
        const valid = ids.filter((id) => {
          const t = findPlayerById(room, id);
          return t && t.alive && t.id !== player.id;
        });
        if (valid.length !== 2) return;
        rd.targetIds = valid;
        sendStateToPlayer(room, player);
        broadcastToRevealedSpectators(room);
      } else {
        if (rd.targetId) return;
        const t = findPlayerById(room, payload.targetId);
        if (!t || !t.alive || t.id === player.id || rd.compliceIds.includes(t.id)) return;
        rd.targetId = t.id;
        rd.openingChoices[player.id] = t.id;
        sendStateToPlayer(room, player);
        broadcastToRevealedSpectators(room);
      }
      return;
    }

    if (rd.openingChoices[player.id]) return;
    const t = findPlayerById(room, payload.targetId);
    if (!t || !t.alive || t.id === player.id) return;

    rd.openingChoices[player.id] = t.id;

    if (player.role === 'DETECTIVE' && !rd.isSpecial5) {
      rd.detectiveScans[player.id] = { scannedId: t.id, pseudo: t.pseudo, role: t.role };
    }

    sendStateToPlayer(room, player);
    broadcastToRevealedSpectators(room);
  });

  socket.on('shield_lock', (raw) => {
    const payload = safeObj(raw);
    const { room, player } = getContext(socket);
    if (!room || !player || !player.alive || room.phase !== 'SHIELD_WINDOW') return;
    // Verrouillage immuable côté serveur
    if (room.roundData.shieldChoices[player.id]) return;
    const choice = payload.choice === 'PROTECT' ? 'PROTECT' : 'PASS';
    if (choice === 'PROTECT' && player.shields < 1) return;
    room.roundData.shieldChoices[player.id] = choice;
    sendStateToPlayer(room, player);
    broadcastToRevealedSpectators(room);
  });

  socket.on('trigger_irl_clue', () => {
    const { room, player } = getContext(socket);
    if (!room || !player || !player.alive || room.phase !== 'DEBATE') return;
    const rd = room.roundData;
    if (rd.isSpecial5 || player.id !== rd.targetId || rd.irlClueTriggered || player.shields < 1) return;

    const killer = findPlayerById(room, rd.killerId);
    if (!killer) return;

    player.shields -= 1;
    player.stats.shieldsSpentClue += 1;
    rd.irlClue = pickClueForKiller(room, killer, 'deduction');
    rd.irlClueTriggered = true;
    rd.irlClueViewers.push(player.id);
    broadcastRoomState(room);
  });

  socket.on('buy_irl_clue', () => {
    const { room, player } = getContext(socket);
    if (!room || !player || !player.alive || room.phase !== 'DEBATE') return;
    const rd = room.roundData;
    if (
      rd.isSpecial5 ||
      player.id === rd.targetId ||
      !rd.irlClueTriggered ||
      rd.irlClueViewers.includes(player.id) ||
      player.shields < 1
    ) return;

    player.shields -= 1;
    player.stats.shieldsSpentClue += 1;
    rd.irlClueViewers.push(player.id);
    sendStateToPlayer(room, player);
    broadcastToRevealedSpectators(room);
  });

  socket.on('debate_buzz', () => {
    const { room, player } = getContext(socket);
    if (!room || !player || !player.alive || room.phase !== 'DEBATE') return;
    const rd = room.roundData;
    if (rd.isSpecial5 || player.id !== rd.targetId) return;
    player.stats.buzzCount += 1;
    startVerdict(room);
  });

  socket.on('verdict_lock', (raw) => {
    const payload = safeObj(raw);
    const { room, player } = getContext(socket);
    if (!room || !player || !player.alive || room.phase !== 'VERDICT') return;
    const rd = room.roundData;

    if (rd.isSpecial5) {
      // Tous les joueurs vivants votent (Tueur + 2 cibles inclus)
      if (rd.specialVotes[player.id]) return;
      if (!rd.targetIds.includes(payload.targetId)) return;
      rd.specialVotes[player.id] = payload.targetId;
      sendStateToPlayer(room, player);
      broadcastToRevealedSpectators(room);
      return;
    }

    if (player.id === rd.targetId) {
      if (rd.verdictAccusation) return;
      const t = findPlayerById(room, payload.targetId);
      if (!t || !t.alive || t.id === player.id) return;
      rd.verdictAccusation = t.id;
      sendStateToPlayer(room, player);
      broadcastToRevealedSpectators(room);
      return;
    }

    if (player.id === rd.killerId) {
      if (rd.killerVerdictLocked) return;
      if (rd.detectiveIds.length > 0 && payload.huntAttempt) {
        const h = findPlayerById(room, payload.huntTargetId);
        if (!h || !h.alive || h.id === player.id) return;
        rd.killerHuntAttempt = true;
        rd.killerHuntTargetId = h.id;
      } else {
        rd.killerHuntAttempt = false;
        rd.killerHuntTargetId = null;
      }
      rd.killerVerdictLocked = true;
      sendStateToPlayer(room, player);
      broadcastToRevealedSpectators(room);
      return;
    }

    // Verrouillage immuable du Pari Secret (civils / complices)
    if (rd.secretBets[player.id]) return;
    const t = findPlayerById(room, payload.targetId);
    if (!t || !t.alive || t.id === player.id) return;
    rd.secretBets[player.id] = t.id;

    sendStateToPlayer(room, player);
    broadcastToRevealedSpectators(room);
  });

  socket.on('duel_submit', (raw) => {
    const payload = safeObj(raw);
    const { room, player } = getContext(socket);
    if (!room || !player || room.phase !== 'DUEL' || !room.duel) return;
    const duel = room.duel;
    if (!duel.playerIds.includes(player.id) || duel.answers[player.id]) return;
    if (!duel.question.options.includes(payload.answer)) return;

    duel.answers[player.id] = payload.answer;
    duel.times[player.id] = Date.now();

    if (duel.playerIds.every((pid) => Boolean(duel.answers[pid]))) {
      finishDuel(room);
    } else {
      sendStateToPlayer(room, player);
    }
  });

  socket.on('play_again', () => {
    const { room } = getContext(socket);
    if (!room || room.phase !== 'FINISHED') return;
    if (room.hostSessionId !== socket.data.sessionId) return;
    resetRoomToLobby(room);
  });

  socket.on('cancel_game', () => {
    const { room } = getContext(socket);
    if (!room || room.phase === 'LOBBY') return;
    if (room.hostSessionId !== socket.data.sessionId) return;
    io.to(room.code).emit('game_cancelled');
    resetRoomToLobby(room);
  });

  socket.on('leave_room', () => {
    detachCurrentRoom(socket);
    socket.emit('left_room');
  });

  socket.on('disconnect', () => {
    const { room, player } = getContext(socket);
    if (!room || !player) return;
    if (player.socketId === socket.id) {
      player.connected = false;
      player.socketId = null;
      broadcastRoomState(room);
      scheduleHostTransferIfNeeded(room);
      checkIdleCleanup(room);
    }
  });
});

server.listen(PORT, () => {
  console.log(
    `1:45 DE SURSIS lancé sur http://localhost:${PORT} (${QUESTIONS.horsDeduction.length + QUESTIONS.deduction.length} questions)`
  );
});
