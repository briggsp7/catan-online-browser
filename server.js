const path = require('path');
const os = require('os');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const TURN_MS = 180000;
const RESOURCES = ['wood', 'brick', 'sheep', 'wheat', 'ore'];

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: process.env.CORS_ORIGIN || true,
    methods: ['GET', 'POST'],
  },
});

app.use(express.static(path.join(__dirname, 'public')));
app.get('/healthz', (req, res) => {
  res.status(200).json({ ok: true });
});
app.get('/config.js', (req, res) => {
  const socketUrl = process.env.SOCKET_URL || '';
  res.type('application/javascript').send(`window.__CATAN_CONFIG__ = { socketUrl: ${JSON.stringify(socketUrl)} };`);
});

const rooms = new Map();

function randInt(max) {
  return Math.floor(Math.random() * max);
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function roomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  while (!code || rooms.has(code)) {
    code = '';
    for (let i = 0; i < 5; i += 1) code += chars[randInt(chars.length)];
  }
  return code;
}

function tileCoords(radius = 2) {
  const coords = [];
  for (let q = -radius; q <= radius; q += 1) {
    for (let r = -radius; r <= radius; r += 1) {
      const s = -q - r;
      if (Math.abs(s) <= radius) coords.push({ q, r });
    }
  }
  return coords;
}

function hexToPixel(q, r, size = 64) {
  const x = size * (Math.sqrt(3) * q + (Math.sqrt(3) / 2) * r);
  const y = size * ((3 / 2) * r);
  return { x, y };
}

function cornerPoint(cx, cy, size, corner) {
  const angleDeg = 60 * corner - 30;
  const angle = (Math.PI / 180) * angleDeg;
  return {
    x: cx + size * Math.cos(angle),
    y: cy + size * Math.sin(angle),
  };
}

function keyPoint(p) {
  return `${p.x.toFixed(4)}:${p.y.toFixed(4)}`;
}

function edgeKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function createBoard() {
  const coords = tileCoords(2);
  const resourceBag = shuffle([
    'wood', 'wood', 'wood', 'wood',
    'brick', 'brick', 'brick',
    'sheep', 'sheep', 'sheep', 'sheep',
    'wheat', 'wheat', 'wheat', 'wheat',
    'ore', 'ore', 'ore',
    'desert',
  ]);
  const numbers = shuffle([2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12]);

  const intersections = [];
  const pointIndex = new Map();
  const edges = [];
  const edgeIndex = new Map();
  const tiles = [];

  const size = 64;
  let robberTileId = null;
  let numberIdx = 0;

  coords.forEach((coord, tileId) => {
    const center = hexToPixel(coord.q, coord.r, size);
    const resource = resourceBag[tileId];
    const tile = {
      id: tileId,
      q: coord.q,
      r: coord.r,
      x: center.x,
      y: center.y,
      resource,
      number: resource === 'desert' ? null : numbers[numberIdx++],
      intersections: [],
    };

    if (resource === 'desert') robberTileId = tile.id;

    for (let c = 0; c < 6; c += 1) {
      const p = cornerPoint(center.x, center.y, size, c);
      const key = keyPoint(p);
      let intersectionId;
      if (!pointIndex.has(key)) {
        intersectionId = intersections.length;
        pointIndex.set(key, intersectionId);
        intersections.push({
          id: intersectionId,
          x: p.x,
          y: p.y,
          tiles: [tile.id],
          neighbors: [],
          building: null,
          port: null,
        });
      } else {
        intersectionId = pointIndex.get(key);
        intersections[intersectionId].tiles.push(tile.id);
      }
      tile.intersections.push(intersectionId);
    }

    for (let c = 0; c < 6; c += 1) {
      const a = tile.intersections[c];
      const b = tile.intersections[(c + 1) % 6];
      const k = edgeKey(a, b);
      if (!edgeIndex.has(k)) {
        const edgeId = edges.length;
        edgeIndex.set(k, edgeId);
        edges.push({ id: edgeId, a, b, tiles: [tile.id], road: null });
      } else {
        const edgeId = edgeIndex.get(k);
        edges[edgeId].tiles.push(tile.id);
      }
    }

    tiles.push(tile);
  });

  edges.forEach((edge) => {
    intersections[edge.a].neighbors.push(edge.b);
    intersections[edge.b].neighbors.push(edge.a);
  });

  intersections.forEach((it) => {
    it.neighbors = [...new Set(it.neighbors)];
  });

  const borderEdges = edges
    .filter((e) => e.tiles.length === 1)
    .map((e) => {
      const x = (intersections[e.a].x + intersections[e.b].x) / 2;
      const y = (intersections[e.a].y + intersections[e.b].y) / 2;
      return { edgeId: e.id, a: e.a, b: e.b, angle: Math.atan2(y, x) };
    })
    .sort((a, b) => a.angle - b.angle);

  const portTypes = shuffle([
    { type: 'any', rate: 3 },
    { type: 'any', rate: 3 },
    { type: 'any', rate: 3 },
    { type: 'any', rate: 3 },
    { type: 'wood', rate: 2 },
    { type: 'brick', rate: 2 },
    { type: 'sheep', rate: 2 },
    { type: 'wheat', rate: 2 },
    { type: 'ore', rate: 2 },
  ]);

  const ports = [];
  for (let i = 0; i < 9; i += 1) {
    const idx = Math.round((i * borderEdges.length) / 9) % borderEdges.length;
    const border = borderEdges[idx];
    const port = {
      id: i,
      intersections: [border.a, border.b],
      type: portTypes[i].type,
      rate: portTypes[i].rate,
    };
    ports.push(port);
    intersections[border.a].port = { type: port.type, rate: port.rate };
    intersections[border.b].port = { type: port.type, rate: port.rate };
  }

  return {
    tiles,
    intersections,
    edges,
    ports,
    robberTileId,
  };
}

function createGame(room) {
  const board = createBoard();
  const playerIds = room.players.map((p) => p.id);
  const snake = [...playerIds, ...[...playerIds].reverse()];

  const deck = shuffle([
    ...Array(14).fill('knight'),
    ...Array(5).fill('victoryPoint'),
    ...Array(2).fill('roadBuilding'),
    ...Array(2).fill('monopoly'),
    ...Array(2).fill('yearOfPlenty'),
  ]);

  const state = {
    phase: 'setup',
    board,
    playerOrder: playerIds,
    turnIndex: 0,
    startedAt: Date.now(),
    turn: {
      playerId: snake[0],
      startedAt: Date.now(),
      endsAt: Date.now() + TURN_MS,
      rolled: false,
      playedDevThisTurn: false,
      awaitingRobberMove: false,
      pendingRoadBuild: 0,
      justPlacedSetupSettlement: null,
    },
    setup: {
      order: snake,
      step: 0,
      awaiting: 'settlement',
    },
    devDeck: deck,
    dice: null,
    longestRoad: { playerId: null, length: 0 },
    largestArmy: { playerId: null, size: 0 },
    pendingTrade: null,
    winnerId: null,
    players: {},
  };

  room.players.forEach((player) => {
    state.players[player.id] = {
      resources: { wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 },
      devCards: { knight: 0, roadBuilding: 0, monopoly: 0, yearOfPlenty: 0 },
      lockedDevCards: { knight: 0, roadBuilding: 0, monopoly: 0, yearOfPlenty: 0 },
      victoryPointCards: 0,
      playedKnights: 0,
      roadsLeft: 15,
      settlementsLeft: 5,
      citiesLeft: 4,
      roadsBuilt: 0,
      settlementsBuilt: 0,
      citiesBuilt: 0,
      victoryPoints: 0,
      connected: true,
    };
  });

  return state;
}

function getRoomBySocket(socket) {
  const code = socket.data.roomCode;
  if (!code) return null;
  return rooms.get(code) || null;
}

function playerState(room, playerId) {
  return room.game.players[playerId];
}

function hasResourceBundle(resources, need) {
  return Object.entries(need).every(([res, count]) => resources[res] >= count);
}

function applyResourceBundle(resources, delta) {
  Object.entries(delta).forEach(([res, val]) => {
    resources[res] += val;
  });
}

function intersectsPlayerOnTile(game, tileId, playerId) {
  const tile = game.board.tiles[tileId];
  return tile.intersections.some((iid) => {
    const b = game.board.intersections[iid].building;
    return b && b.playerId === playerId;
  });
}

function canBuildSettlement(game, playerId, intersectionId, setupMode = false) {
  const intersection = game.board.intersections[intersectionId];
  if (!intersection || intersection.building) return false;

  for (const n of intersection.neighbors) {
    if (game.board.intersections[n].building) return false;
  }

  if (setupMode) return true;

  const touchingOwnRoad = game.board.edges.some((e) => {
    if (e.road !== playerId) return false;
    return e.a === intersectionId || e.b === intersectionId;
  });
  return touchingOwnRoad;
}

function canBuildRoad(game, playerId, edgeId, setupSettlementId = null) {
  const edge = game.board.edges[edgeId];
  if (!edge || edge.road) return false;

  if (setupSettlementId !== null) {
    return edge.a === setupSettlementId || edge.b === setupSettlementId;
  }

  const endpoints = [edge.a, edge.b];
  const touchingOwnBuilding = endpoints.some((iid) => {
    const b = game.board.intersections[iid].building;
    return b && b.playerId === playerId;
  });
  if (touchingOwnBuilding) return true;

  const touchingOwnRoad = game.board.edges.some((e) => {
    if (e.road !== playerId) return false;
    return endpoints.includes(e.a) || endpoints.includes(e.b);
  });
  return touchingOwnRoad;
}

function collectForRoll(room, total) {
  const { game } = room;
  const gained = {};
  room.players.forEach((p) => {
    gained[p.id] = { wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 };
  });

  game.board.tiles.forEach((tile) => {
    if (tile.number !== total) return;
    if (tile.id === game.board.robberTileId) return;
    if (tile.resource === 'desert') return;

    tile.intersections.forEach((iid) => {
      const b = game.board.intersections[iid].building;
      if (!b) return;
      const amount = b.type === 'city' ? 2 : 1;
      gained[b.playerId][tile.resource] += amount;
      game.players[b.playerId].resources[tile.resource] += amount;
    });
  });

  return gained;
}

function randomDiscard(resources, count) {
  const cards = [];
  RESOURCES.forEach((res) => {
    for (let i = 0; i < resources[res]; i += 1) cards.push(res);
  });
  const discarded = { wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 };
  for (let i = 0; i < count && cards.length; i += 1) {
    const idx = randInt(cards.length);
    const res = cards[idx];
    cards.splice(idx, 1);
    resources[res] -= 1;
    discarded[res] += 1;
  }
  return discarded;
}

function roadGraph(game, playerId) {
  const edges = game.board.edges.filter((e) => e.road === playerId);
  const byNode = new Map();
  edges.forEach((e) => {
    if (!byNode.has(e.a)) byNode.set(e.a, []);
    if (!byNode.has(e.b)) byNode.set(e.b, []);
    byNode.get(e.a).push(e);
    byNode.get(e.b).push(e);
  });
  return { edges, byNode };
}

function longestRoadForPlayer(game, playerId) {
  const { edges, byNode } = roadGraph(game, playerId);
  if (!edges.length) return 0;

  function dfs(node, used, len) {
    const building = game.board.intersections[node].building;
    if (building && building.playerId !== playerId) return len;

    let best = len;
    const nextEdges = byNode.get(node) || [];
    for (const edge of nextEdges) {
      if (used.has(edge.id)) continue;
      used.add(edge.id);
      const nextNode = edge.a === node ? edge.b : edge.a;
      best = Math.max(best, dfs(nextNode, used, len + 1));
      used.delete(edge.id);
    }
    return best;
  }

  let maxLen = 0;
  for (const edge of edges) {
    const used = new Set([edge.id]);
    maxLen = Math.max(maxLen, dfs(edge.a, used, 1));
    maxLen = Math.max(maxLen, dfs(edge.b, used, 1));
  }

  return maxLen;
}

function recalcAwards(room) {
  const { game } = room;

  const roadLengths = room.players.map((p) => ({
    playerId: p.id,
    len: longestRoadForPlayer(game, p.id),
  }));

  roadLengths.sort((a, b) => b.len - a.len);
  const topRoad = roadLengths[0];
  const secondRoad = roadLengths[1];
  if (topRoad && topRoad.len >= 5 && (!secondRoad || topRoad.len > secondRoad.len)) {
    game.longestRoad = { playerId: topRoad.playerId, length: topRoad.len };
  } else {
    game.longestRoad = { playerId: null, length: 0 };
  }

  const armies = room.players
    .map((p) => ({ playerId: p.id, size: game.players[p.id].playedKnights }))
    .sort((a, b) => b.size - a.size);
  const topArmy = armies[0];
  const secondArmy = armies[1];
  if (topArmy && topArmy.size >= 3 && (!secondArmy || topArmy.size > secondArmy.size)) {
    game.largestArmy = { playerId: topArmy.playerId, size: topArmy.size };
  } else {
    game.largestArmy = { playerId: null, size: 0 };
  }

  room.players.forEach((p) => {
    const ps = game.players[p.id];
    const structurePoints = ps.settlementsBuilt + ps.citiesBuilt * 2;
    const longest = game.longestRoad.playerId === p.id ? 2 : 0;
    const army = game.largestArmy.playerId === p.id ? 2 : 0;
    ps.victoryPoints = structurePoints + ps.victoryPointCards + longest + army;
  });

  const winner = room.players.find((p) => game.players[p.id].victoryPoints >= 10);
  if (winner) {
    game.phase = 'ended';
    game.winnerId = winner.id;
  }
}

function playerVisible(room, viewerId, playerId) {
  const base = room.players.find((p) => p.id === playerId);
  const ps = room.game.players[playerId];
  const isSelf = viewerId === playerId;
  return {
    id: playerId,
    name: base ? base.name : 'Unknown',
    connected: !!base?.connected,
    resources: isSelf ? ps.resources : { total: Object.values(ps.resources).reduce((a, b) => a + b, 0) },
    devCards: isSelf ? ps.devCards : { total: Object.values(ps.devCards).reduce((a, b) => a + b, 0) },
    lockedDevCards: isSelf ? ps.lockedDevCards : undefined,
    victoryPointCards: isSelf ? ps.victoryPointCards : undefined,
    playedKnights: ps.playedKnights,
    roadsLeft: ps.roadsLeft,
    settlementsLeft: ps.settlementsLeft,
    citiesLeft: ps.citiesLeft,
    victoryPoints: ps.victoryPoints,
  };
}

function serializeState(room, viewerId) {
  const { game } = room;
  return {
    room: {
      code: room.code,
      isPublic: room.isPublic,
      started: !!game,
    },
    game: !game
      ? null
      : {
          phase: game.phase,
          board: game.board,
          playerOrder: game.playerOrder,
          turnIndex: game.turnIndex,
          turn: game.turn,
          setup: game.setup,
          devDeckCount: game.devDeck.length,
          dice: game.dice,
          longestRoad: game.longestRoad,
          largestArmy: game.largestArmy,
          pendingTrade: game.pendingTrade,
          winnerId: game.winnerId,
          players: room.players.map((p) => playerVisible(room, viewerId, p.id)),
        },
  };
}

function emitState(room) {
  room.players.forEach((p) => {
    io.to(p.id).emit('state', serializeState(room, p.id));
  });
}

function activePlayerId(room) {
  return room.game?.turn?.playerId;
}

function ensureTurn(room, socket) {
  return activePlayerId(room) === socket.id;
}

function beginTurn(room, playerId) {
  const now = Date.now();
  const ps = room.game.players[playerId];
  ['knight', 'roadBuilding', 'monopoly', 'yearOfPlenty'].forEach((k) => {
    ps.devCards[k] += ps.lockedDevCards[k];
    ps.lockedDevCards[k] = 0;
  });
  room.game.turn = {
    playerId,
    startedAt: now,
    endsAt: now + TURN_MS,
    rolled: false,
    playedDevThisTurn: false,
    awaitingRobberMove: false,
    pendingRoadBuild: 0,
    justPlacedSetupSettlement: null,
  };
}

function nextTurn(room) {
  const game = room.game;
  game.turnIndex = (game.turnIndex + 1) % game.playerOrder.length;
  beginTurn(room, game.playerOrder[game.turnIndex]);
  game.pendingTrade = null;
}

function startGame(room) {
  room.game = createGame(room);
}

function autoPlaceSetup(room) {
  const { game } = room;
  const pid = game.setup.order[game.setup.step];
  const ps = game.players[pid];
  if (!ps) return;

  if (game.setup.awaiting === 'settlement') {
    const candidate = game.board.intersections.find((i) => canBuildSettlement(game, pid, i.id, true));
    if (!candidate) return;
    candidate.building = { playerId: pid, type: 'settlement' };
    ps.settlementsLeft -= 1;
    ps.settlementsBuilt += 1;
    game.turn.justPlacedSetupSettlement = candidate.id;
    game.setup.awaiting = 'road';
    game.turn.endsAt = Date.now() + TURN_MS;
    recalcAwards(room);
    return;
  }

  const candidateRoad = game.board.edges.find((e) => canBuildRoad(game, pid, e.id, game.turn.justPlacedSetupSettlement));
  if (!candidateRoad) return;
  candidateRoad.road = pid;
  ps.roadsLeft -= 1;
  ps.roadsBuilt += 1;

  const playerCount = game.playerOrder.length;
  const secondRoundStart = playerCount;
  if (game.setup.step >= secondRoundStart) {
    const settlementId = game.turn.justPlacedSetupSettlement;
    game.board.intersections[settlementId].tiles.forEach((tileId) => {
      const tile = game.board.tiles[tileId];
      if (tile.resource !== 'desert') ps.resources[tile.resource] += 1;
    });
  }

  game.turn.justPlacedSetupSettlement = null;
  game.setup.step += 1;
  if (game.setup.step >= game.setup.order.length) {
    game.phase = 'main';
    game.turnIndex = 0;
    beginTurn(room, game.playerOrder[0]);
  } else {
    game.turn.playerId = game.setup.order[game.setup.step];
    game.setup.awaiting = 'settlement';
    game.turn.endsAt = Date.now() + TURN_MS;
  }
  recalcAwards(room);
}

function startTicker(room) {
  if (room.ticker) clearInterval(room.ticker);
  room.ticker = setInterval(() => {
    if (!room.game || room.game.phase === 'ended') return;
    const remaining = room.game.turn.endsAt - Date.now();
    if (remaining <= 0) {
      if (room.game.phase === 'main') {
        nextTurn(room);
      } else if (room.game.phase === 'setup') {
        autoPlaceSetup(room);
      }
      emitState(room);
      return;
    }
    io.to(room.code).emit('timer', { remainingMs: remaining, playerId: room.game.turn.playerId });
  }, 1000);
}

function validName(name) {
  if (!name || typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length < 2 || trimmed.length > 18) return false;
  return /^[a-zA-Z0-9_\- ]+$/.test(trimmed);
}

function assignSocketToRoom(socket, room, name) {
  socket.join(room.code);
  socket.data.roomCode = room.code;

  let player = room.players.find((p) => !p.connected && p.name.toLowerCase() === name.toLowerCase());
  if (player) {
    const oldId = player.id;
    player.id = socket.id;
    player.connected = true;
    if (room.game) {
      room.game.players[socket.id] = room.game.players[oldId];
      delete room.game.players[oldId];
      room.game.playerOrder = room.game.playerOrder.map((id) => (id === oldId ? socket.id : id));
      if (room.game.turn.playerId === oldId) room.game.turn.playerId = socket.id;
      if (room.game.longestRoad.playerId === oldId) room.game.longestRoad.playerId = socket.id;
      if (room.game.largestArmy.playerId === oldId) room.game.largestArmy.playerId = socket.id;
      if (room.game.pendingTrade?.fromPlayerId === oldId) room.game.pendingTrade.fromPlayerId = socket.id;
      if (room.game.pendingTrade?.toPlayerId === oldId) room.game.pendingTrade.toPlayerId = socket.id;
      room.game.board.edges.forEach((e) => {
        if (e.road === oldId) e.road = socket.id;
      });
      room.game.board.intersections.forEach((i) => {
        if (i.building?.playerId === oldId) i.building.playerId = socket.id;
      });
    }
  } else {
    player = { id: socket.id, name, connected: true };
    room.players.push(player);
  }

  return player;
}

function ensureCanJoin(room, socket, name) {
  if (!validName(name)) return 'Invalid name (2-18 chars, letters/numbers/spaces/_/-).';

  const sameName = room.players.find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (sameName && sameName.connected && sameName.id !== socket.id) {
    return 'Name already in use in this room.';
  }

  if (!sameName && room.players.length >= 4) return 'Room is full.';
  if (room.game && room.game.phase === 'ended') return 'Game ended. Create a new room.';

  return null;
}

function startIfReady(room) {
  if (room.game) return;
  if (room.players.length < 2) return;
  if (room.players.every((p) => p.connected)) {
    startGame(room);
    startTicker(room);
  }
}

function emitError(socket, message) {
  socket.emit('action_error', { message });
}

function settlementOwnerOnPort(game, playerId, type) {
  for (const intersection of game.board.intersections) {
    const b = intersection.building;
    if (!b || b.playerId !== playerId) continue;
    if (!intersection.port) continue;
    if (intersection.port.type === 'any') return 3;
    if (intersection.port.type === type) return 2;
  }
  return 4;
}

io.on('connection', (socket) => {
  socket.on('create_room', ({ name, isPublic }) => {
    const trimmed = (name || '').trim();
    if (!validName(trimmed)) {
      emitError(socket, 'Invalid name.');
      return;
    }

    const code = roomCode();
    const room = {
      code,
      isPublic: !!isPublic,
      players: [],
      game: null,
      createdAt: Date.now(),
      ticker: null,
      chat: [],
    };
    rooms.set(code, room);

    assignSocketToRoom(socket, room, trimmed);
    socket.emit('room_joined', { code });
    emitState(room);
  });

  socket.on('join_room', ({ code, name }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) {
      emitError(socket, 'Room not found.');
      return;
    }

    const trimmed = (name || '').trim();
    const err = ensureCanJoin(room, socket, trimmed);
    if (err) {
      emitError(socket, err);
      return;
    }

    assignSocketToRoom(socket, room, trimmed);
    socket.emit('room_joined', { code: room.code });
    startIfReady(room);
    emitState(room);
  });

  socket.on('quick_join', ({ name }) => {
    const trimmed = (name || '').trim();
    if (!validName(trimmed)) {
      emitError(socket, 'Invalid name.');
      return;
    }

    const candidates = [...rooms.values()]
      .filter((r) => r.isPublic && r.players.length < 4 && !r.game)
      .sort((a, b) => a.createdAt - b.createdAt);

    if (!candidates.length) {
      const code = roomCode();
      const room = {
        code,
        isPublic: true,
        players: [],
        game: null,
        createdAt: Date.now(),
        ticker: null,
        chat: [],
      };
      rooms.set(code, room);
      assignSocketToRoom(socket, room, trimmed);
      socket.emit('room_joined', { code: room.code });
      emitState(room);
      return;
    }

    const room = candidates[0];
    const err = ensureCanJoin(room, socket, trimmed);
    if (err) {
      emitError(socket, err);
      return;
    }

    assignSocketToRoom(socket, room, trimmed);
    socket.emit('room_joined', { code: room.code });
    startIfReady(room);
    emitState(room);
  });

  socket.on('start_game', () => {
    const room = getRoomBySocket(socket);
    if (!room) return;
    if (room.game) {
      emitError(socket, 'Game already started.');
      return;
    }
    if (room.players.length < 2) {
      emitError(socket, 'Need at least 2 players.');
      return;
    }
    startGame(room);
    startTicker(room);
    emitState(room);
  });

  socket.on('chat', ({ message, emote }) => {
    const room = getRoomBySocket(socket);
    if (!room) return;
    const player = room.players.find((p) => p.id === socket.id);
    if (!player) return;
    const text = `${(message || '').trim()}`.slice(0, 200);
    const packet = {
      playerId: player.id,
      name: player.name,
      message: text,
      emote: emote || null,
      at: Date.now(),
    };
    room.chat.push(packet);
    room.chat = room.chat.slice(-120);
    io.to(room.code).emit('chat', packet);
  });

  socket.on('roll_dice', () => {
    const room = getRoomBySocket(socket);
    if (!room?.game) return;
    const { game } = room;
    if (game.phase !== 'main') {
      emitError(socket, 'Cannot roll dice during setup.');
      return;
    }
    if (!ensureTurn(room, socket)) {
      emitError(socket, 'Not your turn.');
      return;
    }
    if (game.turn.rolled) {
      emitError(socket, 'You already rolled this turn.');
      return;
    }

    const d1 = randInt(6) + 1;
    const d2 = randInt(6) + 1;
    const total = d1 + d2;
    game.turn.rolled = true;
    game.dice = { d1, d2, total, at: Date.now() };

    if (total === 7) {
      const discards = {};
      room.players.forEach((p) => {
        const ps = game.players[p.id];
        const totalCards = Object.values(ps.resources).reduce((a, b) => a + b, 0);
        if (totalCards > 7) {
          const drop = Math.floor(totalCards / 2);
          discards[p.id] = randomDiscard(ps.resources, drop);
        }
      });
      game.turn.awaitingRobberMove = true;
      io.to(room.code).emit('robber_discard', discards);
    } else {
      const gained = collectForRoll(room, total);
      io.to(room.code).emit('resource_gain', gained);
    }

    recalcAwards(room);
    emitState(room);
  });

  socket.on('build', ({ type, targetId }) => {
    const room = getRoomBySocket(socket);
    if (!room?.game) return;
    const { game } = room;
    const playerId = socket.id;
    const ps = game.players[playerId];

    if (game.phase === 'setup') {
      const setupTurn = game.setup.order[game.setup.step];
      if (setupTurn !== playerId) {
        emitError(socket, 'Not your setup turn.');
        return;
      }

      if (game.setup.awaiting === 'settlement') {
        if (type !== 'settlement') {
          emitError(socket, 'Place settlement first.');
          return;
        }
        if (!canBuildSettlement(game, playerId, targetId, true)) {
          emitError(socket, 'Invalid settlement location.');
          return;
        }
        if (ps.settlementsLeft <= 0) {
          emitError(socket, 'No settlements left.');
          return;
        }
        game.board.intersections[targetId].building = { playerId, type: 'settlement' };
        ps.settlementsLeft -= 1;
        ps.settlementsBuilt += 1;
        game.turn.justPlacedSetupSettlement = targetId;
        game.setup.awaiting = 'road';
        recalcAwards(room);
        emitState(room);
        return;
      }

      if (game.setup.awaiting === 'road') {
        if (type !== 'road') {
          emitError(socket, 'Place road now.');
          return;
        }
        if (!canBuildRoad(game, playerId, targetId, game.turn.justPlacedSetupSettlement)) {
          emitError(socket, 'Road must touch your new settlement.');
          return;
        }
        if (ps.roadsLeft <= 0) {
          emitError(socket, 'No roads left.');
          return;
        }

        game.board.edges[targetId].road = playerId;
        ps.roadsLeft -= 1;
        ps.roadsBuilt += 1;

        const playerCount = game.playerOrder.length;
        const secondRoundStart = playerCount;
        if (game.setup.step >= secondRoundStart) {
          const settlementId = game.turn.justPlacedSetupSettlement;
          game.board.intersections[settlementId].tiles.forEach((tileId) => {
            const tile = game.board.tiles[tileId];
            if (tile.resource !== 'desert') {
              ps.resources[tile.resource] += 1;
            }
          });
        }

        game.turn.justPlacedSetupSettlement = null;
        game.setup.step += 1;
        if (game.setup.step >= game.setup.order.length) {
          game.phase = 'main';
          game.turnIndex = 0;
          beginTurn(room, game.playerOrder[0]);
        } else {
          game.turn.playerId = game.setup.order[game.setup.step];
          game.setup.awaiting = 'settlement';
          game.turn.endsAt = Date.now() + TURN_MS;
        }

        recalcAwards(room);
        emitState(room);
      }

      return;
    }

    if (game.phase !== 'main') {
      emitError(socket, 'Game is not active.');
      return;
    }

    if (!ensureTurn(room, socket)) {
      emitError(socket, 'Not your turn.');
      return;
    }

    if (game.turn.awaitingRobberMove) {
      emitError(socket, 'Move robber before building.');
      return;
    }

    if (type === 'road') {
      const free = game.turn.pendingRoadBuild > 0;
      if (!canBuildRoad(game, playerId, targetId, null)) {
        emitError(socket, 'Invalid road placement.');
        return;
      }
      if (ps.roadsLeft <= 0) {
        emitError(socket, 'No roads left.');
        return;
      }
      if (!free && !hasResourceBundle(ps.resources, { wood: 1, brick: 1 })) {
        emitError(socket, 'Need 1 wood + 1 brick.');
        return;
      }

      if (!free) applyResourceBundle(ps.resources, { wood: -1, brick: -1 });
      game.board.edges[targetId].road = playerId;
      ps.roadsLeft -= 1;
      ps.roadsBuilt += 1;
      if (free) game.turn.pendingRoadBuild -= 1;
    } else if (type === 'settlement') {
      if (!canBuildSettlement(game, playerId, targetId, false)) {
        emitError(socket, 'Invalid settlement placement.');
        return;
      }
      if (ps.settlementsLeft <= 0) {
        emitError(socket, 'No settlements left.');
        return;
      }
      if (!hasResourceBundle(ps.resources, { wood: 1, brick: 1, sheep: 1, wheat: 1 })) {
        emitError(socket, 'Need wood + brick + sheep + wheat.');
        return;
      }

      applyResourceBundle(ps.resources, { wood: -1, brick: -1, sheep: -1, wheat: -1 });
      game.board.intersections[targetId].building = { playerId, type: 'settlement' };
      ps.settlementsLeft -= 1;
      ps.settlementsBuilt += 1;
    } else if (type === 'city') {
      const intersection = game.board.intersections[targetId];
      if (!intersection?.building || intersection.building.playerId !== playerId || intersection.building.type !== 'settlement') {
        emitError(socket, 'Need your settlement to upgrade.');
        return;
      }
      if (ps.citiesLeft <= 0) {
        emitError(socket, 'No cities left.');
        return;
      }
      if (!hasResourceBundle(ps.resources, { wheat: 2, ore: 3 })) {
        emitError(socket, 'Need 2 wheat + 3 ore.');
        return;
      }
      applyResourceBundle(ps.resources, { wheat: -2, ore: -3 });
      intersection.building = { playerId, type: 'city' };
      ps.citiesLeft -= 1;
      ps.citiesBuilt += 1;
      ps.settlementsBuilt -= 1;
      ps.settlementsLeft += 1;
    } else {
      emitError(socket, 'Unknown build type.');
      return;
    }

    recalcAwards(room);
    emitState(room);
  });

  socket.on('move_robber', ({ tileId, targetPlayerId }) => {
    const room = getRoomBySocket(socket);
    if (!room?.game) return;
    const { game } = room;
    if (!ensureTurn(room, socket)) {
      emitError(socket, 'Not your turn.');
      return;
    }
    if (!game.turn.awaitingRobberMove) {
      emitError(socket, 'Robber move not required now.');
      return;
    }
    if (tileId === game.board.robberTileId) {
      emitError(socket, 'Robber must move to a new tile.');
      return;
    }
    const tile = game.board.tiles[tileId];
    if (!tile) {
      emitError(socket, 'Invalid tile.');
      return;
    }

    game.board.robberTileId = tileId;
    game.turn.awaitingRobberMove = false;

    const victims = room.players
      .map((p) => p.id)
      .filter((pid) => pid !== socket.id)
      .filter((pid) => intersectsPlayerOnTile(game, tileId, pid))
      .filter((pid) => Object.values(game.players[pid].resources).reduce((a, b) => a + b, 0) > 0);

    let stolen = null;
    if (victims.length) {
      const victim = victims.includes(targetPlayerId) ? targetPlayerId : victims[randInt(victims.length)];
      const cards = [];
      RESOURCES.forEach((res) => {
        for (let i = 0; i < game.players[victim].resources[res]; i += 1) cards.push(res);
      });
      if (cards.length) {
        const picked = cards[randInt(cards.length)];
        game.players[victim].resources[picked] -= 1;
        game.players[socket.id].resources[picked] += 1;
        stolen = { from: victim, to: socket.id, resource: picked };
      }
    }

    io.to(room.code).emit('robber_moved', { tileId, stolen });
    recalcAwards(room);
    emitState(room);
  });

  socket.on('buy_dev_card', () => {
    const room = getRoomBySocket(socket);
    if (!room?.game) return;
    const { game } = room;
    if (!ensureTurn(room, socket)) {
      emitError(socket, 'Not your turn.');
      return;
    }
    if (game.phase !== 'main') {
      emitError(socket, 'Not available in setup.');
      return;
    }
    if (!hasResourceBundle(game.players[socket.id].resources, { sheep: 1, wheat: 1, ore: 1 })) {
      emitError(socket, 'Need sheep + wheat + ore.');
      return;
    }
    if (!game.devDeck.length) {
      emitError(socket, 'Development deck is empty.');
      return;
    }

    const card = game.devDeck.pop();
    const ps = game.players[socket.id];
    applyResourceBundle(ps.resources, { sheep: -1, wheat: -1, ore: -1 });

    if (card === 'victoryPoint') {
      ps.victoryPointCards += 1;
    } else {
      ps.lockedDevCards[card] += 1;
    }

    io.to(socket.id).emit('dev_card_bought', { card });
    recalcAwards(room);
    emitState(room);
  });

  socket.on('play_dev_card', ({ cardType, payload }) => {
    const room = getRoomBySocket(socket);
    if (!room?.game) return;
    const { game } = room;
    const playerId = socket.id;
    const ps = game.players[playerId];

    if (!ensureTurn(room, socket)) {
      emitError(socket, 'Not your turn.');
      return;
    }
    if (game.phase !== 'main') {
      emitError(socket, 'Not available in setup.');
      return;
    }
    if (game.turn.playedDevThisTurn) {
      emitError(socket, 'Only one development card per turn.');
      return;
    }
    if (!ps.devCards[cardType] || ps.devCards[cardType] <= 0) {
      emitError(socket, 'You do not have this development card available.');
      return;
    }

    ps.devCards[cardType] -= 1;
    game.turn.playedDevThisTurn = true;

    if (cardType === 'knight') {
      ps.playedKnights += 1;
      game.turn.awaitingRobberMove = true;
    } else if (cardType === 'roadBuilding') {
      game.turn.pendingRoadBuild += 2;
    } else if (cardType === 'yearOfPlenty') {
      const picks = Array.isArray(payload?.resources) ? payload.resources : [];
      if (picks.length !== 2 || picks.some((r) => !RESOURCES.includes(r))) {
        emitError(socket, 'Year of Plenty requires 2 valid resources.');
        ps.devCards[cardType] += 1;
        game.turn.playedDevThisTurn = false;
        return;
      }
      picks.forEach((r) => {
        ps.resources[r] += 1;
      });
    } else if (cardType === 'monopoly') {
      const resource = payload?.resource;
      if (!RESOURCES.includes(resource)) {
        emitError(socket, 'Monopoly requires a valid resource.');
        ps.devCards[cardType] += 1;
        game.turn.playedDevThisTurn = false;
        return;
      }
      let collected = 0;
      room.players.forEach((p) => {
        if (p.id === playerId) return;
        const amount = game.players[p.id].resources[resource];
        if (amount > 0) {
          game.players[p.id].resources[resource] -= amount;
          collected += amount;
        }
      });
      ps.resources[resource] += collected;
      io.to(room.code).emit('monopoly_result', { playerId, resource, amount: collected });
    }

    recalcAwards(room);
    emitState(room);
  });

  socket.on('bank_trade', ({ giveResource, receiveResource }) => {
    const room = getRoomBySocket(socket);
    if (!room?.game) return;
    const { game } = room;
    const playerId = socket.id;
    const ps = game.players[playerId];

    if (!ensureTurn(room, socket)) {
      emitError(socket, 'Not your turn.');
      return;
    }
    if (!RESOURCES.includes(giveResource) || !RESOURCES.includes(receiveResource) || giveResource === receiveResource) {
      emitError(socket, 'Invalid bank trade resources.');
      return;
    }

    const rate = settlementOwnerOnPort(game, playerId, giveResource);
    if (ps.resources[giveResource] < rate) {
      emitError(socket, `Need ${rate} ${giveResource} for this trade.`);
      return;
    }

    ps.resources[giveResource] -= rate;
    ps.resources[receiveResource] += 1;
    io.to(room.code).emit('bank_trade_done', { playerId, giveResource, receiveResource, rate });

    recalcAwards(room);
    emitState(room);
  });

  socket.on('offer_trade', ({ toPlayerId, give, receive }) => {
    const room = getRoomBySocket(socket);
    if (!room?.game) return;
    const { game } = room;
    const playerId = socket.id;
    const ps = game.players[playerId];

    if (!ensureTurn(room, socket)) {
      emitError(socket, 'Not your turn.');
      return;
    }
    if (game.pendingTrade) {
      emitError(socket, 'Resolve current trade first.');
      return;
    }

    const validBundle = (bundle) =>
      bundle && typeof bundle === 'object' && RESOURCES.every((r) => Number.isInteger(bundle[r] || 0) && bundle[r] >= 0);

    if (!validBundle(give) || !validBundle(receive)) {
      emitError(socket, 'Invalid trade bundle.');
      return;
    }

    if (!hasResourceBundle(ps.resources, give)) {
      emitError(socket, 'You do not have resources to offer.');
      return;
    }

    const allowedTarget = !toPlayerId || room.players.some((p) => p.id === toPlayerId);
    if (!allowedTarget) {
      emitError(socket, 'Target player not found.');
      return;
    }

    game.pendingTrade = {
      fromPlayerId: playerId,
      toPlayerId: toPlayerId || null,
      give,
      receive,
      createdAt: Date.now(),
    };

    emitState(room);
  });

  socket.on('respond_trade', ({ accept }) => {
    const room = getRoomBySocket(socket);
    if (!room?.game) return;
    const { game } = room;
    const trade = game.pendingTrade;
    if (!trade) {
      emitError(socket, 'No pending trade.');
      return;
    }

    const responderId = socket.id;
    if (trade.toPlayerId && trade.toPlayerId !== responderId) {
      emitError(socket, 'Trade is not offered to you.');
      return;
    }
    if (trade.fromPlayerId === responderId) {
      emitError(socket, 'Offerer cannot respond as counterparty.');
      return;
    }

    if (!accept) {
      if (trade.toPlayerId === responderId) {
        game.pendingTrade = null;
      }
      emitState(room);
      return;
    }

    const fromPs = game.players[trade.fromPlayerId];
    const toPs = game.players[responderId];

    if (!hasResourceBundle(fromPs.resources, trade.give) || !hasResourceBundle(toPs.resources, trade.receive)) {
      emitError(socket, 'One side no longer has required resources.');
      game.pendingTrade = null;
      emitState(room);
      return;
    }

    applyResourceBundle(fromPs.resources, Object.fromEntries(RESOURCES.map((r) => [r, -(trade.give[r] || 0) + (trade.receive[r] || 0)])));
    applyResourceBundle(toPs.resources, Object.fromEntries(RESOURCES.map((r) => [r, -(trade.receive[r] || 0) + (trade.give[r] || 0)])));

    io.to(room.code).emit('trade_completed', { fromPlayerId: trade.fromPlayerId, toPlayerId: responderId, give: trade.give, receive: trade.receive });
    game.pendingTrade = null;

    recalcAwards(room);
    emitState(room);
  });

  socket.on('end_turn', () => {
    const room = getRoomBySocket(socket);
    if (!room?.game) return;
    if (!ensureTurn(room, socket)) {
      emitError(socket, 'Not your turn.');
      return;
    }
    if (room.game.phase !== 'main') {
      emitError(socket, 'Cannot end turn during setup.');
      return;
    }
    if (!room.game.turn.rolled) {
      emitError(socket, 'Roll dice first.');
      return;
    }
    if (room.game.turn.awaitingRobberMove) {
      emitError(socket, 'Move robber before ending turn.');
      return;
    }
    if (room.game.turn.pendingRoadBuild > 0) {
      emitError(socket, 'Place remaining free roads first.');
      return;
    }

    nextTurn(room);
    emitState(room);
  });

  socket.on('new_game_same_room', () => {
    const room = getRoomBySocket(socket);
    if (!room) return;
    if (room.players.length < 2) {
      emitError(socket, 'Need at least 2 players.');
      return;
    }
    room.game = createGame(room);
    emitState(room);
  });

  socket.on('disconnect', () => {
    const room = getRoomBySocket(socket);
    if (!room) return;

    const player = room.players.find((p) => p.id === socket.id);
    if (player) player.connected = false;

    const noConnected = room.players.every((p) => !p.connected);
    if (noConnected) {
      if (room.ticker) clearInterval(room.ticker);
      rooms.delete(room.code);
      return;
    }

    emitState(room);
  });
});

function getLanUrls(port) {
  const nets = os.networkInterfaces();
  const urls = [];
  Object.values(nets).forEach((entries) => {
    (entries || []).forEach((entry) => {
      if (entry.family === 'IPv4' && !entry.internal) {
        urls.push(`http://${entry.address}:${port}`);
      }
    });
  });
  return urls;
}

server.listen(PORT, HOST, () => {
  console.log(`Catan server running on http://localhost:${PORT}`);
  const lanUrls = getLanUrls(PORT);
  if (lanUrls.length) {
    console.log('Share one of these LAN URLs with other computers:');
    lanUrls.forEach((url) => console.log(`- ${url}`));
  }
});
