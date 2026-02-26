const socket = io(window.__CATAN_CONFIG__?.socketUrl || undefined);

const RESOURCES = ['wood', 'brick', 'sheep', 'wheat', 'ore'];
const appState = {
  roomCode: null,
  state: null,
  mode: null,
  lastTimerMs: 180000,
  pending: 0,
  chat: [],
};

const el = {
  lobby: document.getElementById('lobby'),
  game: document.getElementById('game'),
  lobbyStatus: document.getElementById('lobbyStatus'),
  nameInput: document.getElementById('nameInput'),
  roomCodeInput: document.getElementById('roomCodeInput'),
  quickJoinBtn: document.getElementById('quickJoinBtn'),
  createPublicBtn: document.getElementById('createPublicBtn'),
  createPrivateBtn: document.getElementById('createPrivateBtn'),
  joinRoomBtn: document.getElementById('joinRoomBtn'),
  roomCode: document.getElementById('roomCode'),
  turnLabel: document.getElementById('turnLabel'),
  turnTimer: document.getElementById('turnTimer'),
  boardSvg: document.getElementById('boardSvg'),
  playersList: document.getElementById('playersList'),
  resourceList: document.getElementById('resourceList'),
  devCards: document.getElementById('devCards'),
  tradeGrid: document.getElementById('tradeGrid'),
  tradeTarget: document.getElementById('tradeTarget'),
  bankGive: document.getElementById('bankGive'),
  bankReceive: document.getElementById('bankReceive'),
  bankTradeBtn: document.getElementById('bankTradeBtn'),
  sendTradeBtn: document.getElementById('sendTradeBtn'),
  acceptTradeBtn: document.getElementById('acceptTradeBtn'),
  rejectTradeBtn: document.getElementById('rejectTradeBtn'),
  rollDiceBtn: document.getElementById('rollDiceBtn'),
  buyDevBtn: document.getElementById('buyDevBtn'),
  endTurnBtn: document.getElementById('endTurnBtn'),
  chatLog: document.getElementById('chatLog'),
  chatInput: document.getElementById('chatInput'),
  sendChatBtn: document.getElementById('sendChatBtn'),
  diceResult: document.getElementById('diceResult'),
  networkWait: document.getElementById('networkWait'),
};

function nameValue() {
  return (el.nameInput.value || '').trim();
}

function setPending(delta) {
  appState.pending = Math.max(0, appState.pending + delta);
  el.networkWait.classList.toggle('hidden', appState.pending === 0);
}

function emit(event, payload = {}) {
  setPending(1);
  socket.emit(event, payload);
}

function me() {
  if (!appState.state?.game) return null;
  return appState.state.game.players.find((p) => p.id === socket.id) || null;
}

function isMyTurn() {
  return appState.state?.game?.turn?.playerId === socket.id;
}

function showStatus(msg, bad = false) {
  el.lobbyStatus.textContent = msg;
  el.lobbyStatus.style.color = bad ? '#9f241f' : '#204f2e';
}

function setupResourceInputs() {
  el.tradeGrid.innerHTML = '';
  for (const r of RESOURCES) {
    const labelGive = document.createElement('label');
    labelGive.textContent = `Give ${r}`;
    const inputGive = document.createElement('input');
    inputGive.type = 'number';
    inputGive.min = '0';
    inputGive.value = '0';
    inputGive.id = `give-${r}`;

    const labelGet = document.createElement('label');
    labelGet.textContent = `Get ${r}`;
    const inputGet = document.createElement('input');
    inputGet.type = 'number';
    inputGet.min = '0';
    inputGet.value = '0';
    inputGet.id = `get-${r}`;

    const wrap = document.createElement('div');
    wrap.appendChild(labelGive);
    wrap.appendChild(inputGive);

    const mid = document.createElement('div');
    mid.appendChild(labelGet);
    mid.appendChild(inputGet);

    const spacer = document.createElement('div');
    spacer.textContent = '';

    el.tradeGrid.appendChild(wrap);
    el.tradeGrid.appendChild(mid);
    el.tradeGrid.appendChild(spacer);
  }

  el.bankGive.innerHTML = RESOURCES.map((r) => `<option value="${r}">${r}</option>`).join('');
  el.bankReceive.innerHTML = RESOURCES.map((r) => `<option value="${r}">${r}</option>`).join('');
}

function bundle(prefix) {
  const b = {};
  for (const r of RESOURCES) {
    const v = Number(document.getElementById(`${prefix}-${r}`)?.value || 0);
    b[r] = Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  }
  return b;
}

function points(centerX, centerY, size = 64) {
  const pts = [];
  for (let c = 0; c < 6; c += 1) {
    const angle = ((60 * c - 30) * Math.PI) / 180;
    pts.push(`${centerX + size * Math.cos(angle)},${centerY + size * Math.sin(angle)}`);
  }
  return pts.join(' ');
}

function line(x1, y1, x2, y2, cls) {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${cls}"/>`;
}

function circle(x, y, r, cls) {
  return `<circle cx="${x}" cy="${y}" r="${r}" class="${cls}"/>`;
}

function renderBoard() {
  const game = appState.state?.game;
  if (!game) return;
  const { board } = game;
  const mine = socket.id;

  let markup = '';

  for (const t of board.tiles) {
    markup += `<polygon points="${points(t.x, t.y)}" class="tile ${t.resource}" data-tile="${t.id}"/>`;
    if (t.number) {
      markup += `<circle cx="${t.x}" cy="${t.y}" r="18" class="number-token"/>`;
      markup += `<text x="${t.x}" y="${t.y}" class="number-text ${t.number === 6 || t.number === 8 ? 'number-hot' : ''}">${t.number}</text>`;
    }
  }

  for (const port of board.ports) {
    const i1 = board.intersections[port.intersections[0]];
    const i2 = board.intersections[port.intersections[1]];
    const px = (i1.x + i2.x) / 2;
    const py = (i1.y + i2.y) / 2;
    markup += `<text x="${px}" y="${py}" class="port-label">${port.type === 'any' ? '3:1' : `${port.type} 2:1`}</text>`;
  }

  for (const e of board.edges) {
    const a = board.intersections[e.a];
    const b = board.intersections[e.b];
    let cls = 'edge';
    if (e.road) cls += e.road === mine ? ' road-me' : ' road-opp';
    markup += line(a.x, a.y, b.x, b.y, cls);
  }

  for (const i of board.intersections) {
    let cls = 'intersection';
    if (i.building) {
      const owner = i.building.playerId === mine ? 'me' : 'opp';
      cls += ` ${i.building.type}-${owner}`;
    }
    const radius = i.building?.type === 'city' ? 9 : 6;
    markup += circle(i.x, i.y, radius, cls);
  }

  const robberTile = board.tiles.find((t) => t.id === board.robberTileId);
  if (robberTile) {
    markup += `<circle cx="${robberTile.x + 24}" cy="${robberTile.y - 22}" r="10" class="robber"/>`;
  }

  el.boardSvg.innerHTML = markup;

  const edges = el.boardSvg.querySelectorAll('.edge');
  edges.forEach((elem, idx) => {
    elem.addEventListener('click', () => {
      if (appState.mode !== 'road') return;
      emit('build', { type: 'road', targetId: idx });
    });
  });

  const intersections = el.boardSvg.querySelectorAll('.intersection');
  intersections.forEach((elem, idx) => {
    elem.addEventListener('click', () => {
      if (appState.mode === 'settlement') emit('build', { type: 'settlement', targetId: idx });
      if (appState.mode === 'city') emit('build', { type: 'city', targetId: idx });
    });
  });

  const tiles = el.boardSvg.querySelectorAll('.tile');
  tiles.forEach((elem, idx) => {
    elem.addEventListener('click', () => {
      if (!game.turn.awaitingRobberMove) return;
      emit('move_robber', { tileId: idx });
    });
  });
}

function renderPlayers() {
  const game = appState.state?.game;
  if (!game) return;
  el.playersList.innerHTML = game.players
    .map((p) => {
      const turn = game.turn.playerId === p.id ? ' ⏵' : '';
      const status = p.connected ? '' : ' (offline)';
      return `<li><strong>${p.name}</strong>${turn}${status} - VP ${p.victoryPoints} - Knights ${p.playedKnights}</li>`;
    })
    .join('');

  const my = me();
  if (!my) return;
  el.resourceList.innerHTML = RESOURCES.map((r) => `<div>${r}: <strong>${my.resources[r] || 0}</strong></div>`).join('');

  const dev = my.devCards || {};
  el.devCards.innerHTML = `
    <div>Knight: <strong>${dev.knight || 0}</strong></div>
    <div>Road Build: <strong>${dev.roadBuilding || 0}</strong></div>
    <div>Monopoly: <strong>${dev.monopoly || 0}</strong></div>
    <div>Year Plenty: <strong>${dev.yearOfPlenty || 0}</strong></div>
    <div>VP cards: <strong>${my.victoryPointCards || 0}</strong></div>
  `;

  const others = game.players.filter((p) => p.id !== socket.id);
  const opts = ['<option value="">Any player</option>']
    .concat(others.map((p) => `<option value="${p.id}">${p.name}</option>`));
  el.tradeTarget.innerHTML = opts.join('');
}

function renderTurn() {
  const game = appState.state?.game;
  if (!game) return;
  const active = game.players.find((p) => p.id === game.turn.playerId);
  el.turnLabel.textContent = active ? active.name : '-';

  if (game.dice) el.diceResult.textContent = `Dice: ${game.dice.d1} + ${game.dice.d2} = ${game.dice.total}`;

  const warning = appState.lastTimerMs < 30000;
  el.turnTimer.classList.toggle('warning', warning);

  const isTurn = isMyTurn();
  const disableAction = !isTurn || game.phase === 'ended';
  el.rollDiceBtn.disabled = disableAction || game.phase !== 'main' || game.turn.rolled;
  el.buyDevBtn.disabled = disableAction || game.phase !== 'main';
  el.endTurnBtn.disabled = disableAction || game.phase !== 'main';
  el.bankTradeBtn.disabled = disableAction || game.phase !== 'main';
  el.sendTradeBtn.disabled = disableAction || game.phase !== 'main';

  if (game.phase === 'setup') {
    const who = game.setup.order[game.setup.step];
    const p = game.players.find((x) => x.id === who);
    el.turnLabel.textContent = `${p ? p.name : 'Unknown'} setup: ${game.setup.awaiting}`;
  }

  if (game.phase === 'ended') {
    const winner = game.players.find((p) => p.id === game.winnerId);
    const text = winner ? `${winner.name} wins with ${winner.victoryPoints} VP` : 'Game ended';
    el.turnLabel.textContent = text;
  }
}

function renderTradeState() {
  const game = appState.state?.game;
  if (!game) return;
  const t = game.pendingTrade;
  const canRespond = t && t.fromPlayerId !== socket.id && (!t.toPlayerId || t.toPlayerId === socket.id);
  el.acceptTradeBtn.disabled = !canRespond;
  el.rejectTradeBtn.disabled = !canRespond;
}

function renderChat() {
  el.chatLog.innerHTML = appState.chat
    .slice(-80)
    .map((entry) => `<div><strong>${entry.name}:</strong> ${entry.emote || ''} ${entry.message || ''}</div>`)
    .join('');
  el.chatLog.scrollTop = el.chatLog.scrollHeight;
}

function render() {
  const hasRoom = !!appState.roomCode;
  el.lobby.classList.toggle('hidden', hasRoom);
  el.game.classList.toggle('hidden', !hasRoom);

  if (!hasRoom || !appState.state?.game) return;

  el.roomCode.textContent = appState.roomCode;
  renderBoard();
  renderPlayers();
  renderTurn();
  renderTradeState();
  renderChat();
}

el.quickJoinBtn.addEventListener('click', () => {
  const name = nameValue();
  emit('quick_join', { name });
});

el.createPublicBtn.addEventListener('click', () => {
  const name = nameValue();
  emit('create_room', { name, isPublic: true });
});

el.createPrivateBtn.addEventListener('click', () => {
  const name = nameValue();
  emit('create_room', { name, isPublic: false });
});

el.joinRoomBtn.addEventListener('click', () => {
  const name = nameValue();
  const code = (el.roomCodeInput.value || '').trim().toUpperCase();
  emit('join_room', { code, name });
});

el.rollDiceBtn.addEventListener('click', () => emit('roll_dice'));
el.buyDevBtn.addEventListener('click', () => emit('buy_dev_card'));
el.endTurnBtn.addEventListener('click', () => emit('end_turn'));

for (const btn of document.querySelectorAll('.build-actions button[data-mode]')) {
  btn.addEventListener('click', () => {
    appState.mode = btn.dataset.mode;
    for (const b of document.querySelectorAll('.build-actions button[data-mode]')) {
      b.style.outline = b === btn ? '2px solid #0d5f54' : 'none';
    }
  });
}

el.bankTradeBtn.addEventListener('click', () => {
  emit('bank_trade', {
    giveResource: el.bankGive.value,
    receiveResource: el.bankReceive.value,
  });
});

el.sendTradeBtn.addEventListener('click', () => {
  emit('offer_trade', {
    toPlayerId: el.tradeTarget.value || null,
    give: bundle('give'),
    receive: bundle('get'),
  });
});

el.acceptTradeBtn.addEventListener('click', () => emit('respond_trade', { accept: true }));
el.rejectTradeBtn.addEventListener('click', () => emit('respond_trade', { accept: false }));

for (const btn of document.querySelectorAll('.playDevBtn')) {
  btn.addEventListener('click', () => {
    const cardType = btn.dataset.dev;
    if (cardType === 'yearOfPlenty') {
      const r1 = prompt('Year of Plenty: first resource (wood/brick/sheep/wheat/ore)');
      const r2 = prompt('Year of Plenty: second resource');
      emit('play_dev_card', { cardType, payload: { resources: [r1, r2] } });
      return;
    }
    if (cardType === 'monopoly') {
      const resource = prompt('Monopoly resource (wood/brick/sheep/wheat/ore)');
      emit('play_dev_card', { cardType, payload: { resource } });
      return;
    }
    emit('play_dev_card', { cardType, payload: {} });
  });
}

el.sendChatBtn.addEventListener('click', () => {
  const message = el.chatInput.value.trim();
  if (!message) return;
  socket.emit('chat', { message });
  el.chatInput.value = '';
});

for (const btn of document.querySelectorAll('.emoteBtn')) {
  btn.addEventListener('click', () => {
    socket.emit('chat', { emote: btn.dataset.emote, message: '' });
  });
}

socket.on('room_joined', ({ code }) => {
  appState.roomCode = code;
  showStatus(`Joined room ${code}`);
  render();
});

socket.on('state', (state) => {
  appState.state = state;
  setPending(-1);
  render();
});

socket.on('timer', ({ remainingMs }) => {
  appState.lastTimerMs = remainingMs;
  el.turnTimer.textContent = Math.max(0, Math.ceil(remainingMs / 1000));
  renderTurn();
});

socket.on('chat', (entry) => {
  appState.chat.push(entry);
  renderChat();
});

socket.on('action_error', ({ message }) => {
  setPending(-1);
  alert(message);
});

socket.on('resource_gain', (gained) => {
  const lines = Object.entries(gained)
    .map(([pid, bundle]) => {
      const total = Object.values(bundle).reduce((a, b) => a + b, 0);
      if (!total) return null;
      const p = appState.state?.game?.players.find((x) => x.id === pid);
      const who = p ? p.name : 'Player';
      return `${who} gains ${RESOURCES.map((r) => `${bundle[r] || 0} ${r}`).join(', ')}`;
    })
    .filter(Boolean);
  if (lines.length) alert(lines.join('\n'));
});

socket.on('dev_card_bought', ({ card }) => {
  alert(`You bought: ${card}`);
});

socket.on('robber_discard', () => {
  alert('A 7 was rolled. Players above 7 cards discarded randomly. Move the robber.');
});

socket.on('robber_moved', ({ stolen }) => {
  if (stolen) {
    const from = appState.state?.game?.players.find((p) => p.id === stolen.from)?.name || 'Player';
    const to = appState.state?.game?.players.find((p) => p.id === stolen.to)?.name || 'Player';
    alert(`Robber steal: ${to} stole ${stolen.resource} from ${from}`);
  }
});

socket.on('trade_completed', ({ fromPlayerId, toPlayerId }) => {
  const from = appState.state?.game?.players.find((p) => p.id === fromPlayerId)?.name || 'Player';
  const to = appState.state?.game?.players.find((p) => p.id === toPlayerId)?.name || 'Player';
  alert(`Trade completed between ${from} and ${to}`);
});

socket.on('monopoly_result', ({ playerId, resource, amount }) => {
  const p = appState.state?.game?.players.find((x) => x.id === playerId);
  alert(`${p ? p.name : 'A player'} took ${amount} ${resource} with Monopoly.`);
});

setupResourceInputs();
render();
showStatus('Choose a name and create or join a room.');
