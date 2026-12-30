function isPermissionError(e) {
  return /permission[ _-]?denied|access[ _-]?denied|insufficient permissions/i.test(
    String(e?.code) + ' ' + String(e?.message),
  );
}
const hostGraceMs = 3 * 60 * 1000;
class FirebaseManager {
  async init() {
    const local = ['localhost', '127.0.0.1'].includes(location.hostname);
    const config = local
      ? {
          projectId: 'demo-bunker',
          apiKey: 'demo',
          databaseURL: 'https://demo-bunker-default-rtdb.firebaseio.com',
        }
      : await (await fetch('./config.json')).json();
    if (!config.projectId) throw Error('Firebase ещё не подключён');
    firebase.initializeApp(config);
    this.db = firebase.database();
    const auth = firebase.auth();
    if (local) {
      auth.useEmulator('http://127.0.0.1:9099', { disableWarnings: true });
      this.db.useEmulator('127.0.0.1', 9000);
    }
    await new Promise((resolve, reject) => {
      const stop = auth.onAuthStateChanged(() => {
        stop();
        resolve();
      }, reject);
    });
    this.uid = (auth.currentUser || (await auth.signInAnonymously()).user).uid;
    this.db.ref('.info/serverTimeOffset').on('value', (s) => {
      this.offset = s.val() || 0;
    });
    this.db.ref('.info/connected').on('value', (s) => {
      document.getElementById('offline').hidden = s.val();
    });
  }

  async cleanup() {
    const offset = (await this.db.ref('.info/serverTimeOffset').once('value')).val() || 0;
    const expired = await this.db
      .ref('expiry')
      .orderByChild('at')
      .endAt(Date.now() + offset - 86405000)
      .limitToFirst(100)
      .get();
    for (const id of Object.keys(expired.val() || {})) {
      const key = (
        await this.db
          .ref('purge/' + id)
          .get()
          .catch(() => null)
      )?.val();
      if (!key) continue;
      try {
        await this.db
          .ref()
          .update({ ['rooms/' + key]: null, ['expiry/' + id]: null, ['purge/' + id]: null });
      } catch (e) {
        if (e.code !== 'PERMISSION_DENIED') throw e;
      }
    }
  }
  async saveWithExpiry(ref, update, ended) {
    const id = ended ? this.db.ref('expiry').push().key : this.latest.endId;
    const changes = {};
    if (id) {
      changes['expiry/' + id] = ended ? { at: ended } : null;
      changes['purge/' + id] = ended ? this.base.key : null;
      if (ended) update.endId = id;
    }
    for (const [path, val] of Object.entries(update))
      changes['rooms/' + this.base.key + '/' + (ref === this.board ? 'board/' : '') + path] = val;
    return this.db.ref().update(changes);
  }
  async explainRefusal(board, name) {
    const [count, step] = await Promise.all(
      ['count', 'step'].map((k) =>
        board
          .child(k)
          .get()
          .then((s) => s.val()),
      ),
    );
    if (!count) return 'Комната не найдена. Проверьте код или попросите новую ссылку у ведущего.';
    if (step != null)
      return 'Партия уже началась или завершена. Вернуться можно из того же браузера, где вы играли.';
    if (count >= 16) return 'Все 16 мест заняты. Попросите ведущего освободить место.';
    // Firebase allows a nonmember to verify that an exact name is free, never to read the owner.
    try {
      await board.child('names/n' + name.toLowerCase()).get();
    } catch (e) {
      if (isPermissionError(e)) return 'Это имя уже занято в комнате. Выберите другое имя.';
      throw e;
    }
    return '';
  }

  async enter(code, name, create, render, onError) {
    if (!/^[A-HJ-NP-Z2-9]{4}$/.test(code)) throw Error('Укажите код из 4 знаков');
    this.base = this.db.ref('rooms/' + code);
    const board = this.base.child('board');
    this.board = board;
    name = name.normalize('NFKC').trim().replace(/\s+/gu, ' ');
    const member = board.child('players/' + this.uid);
    const existing = create ? null : (await member.get()).val();
    if (existing && name) {
      const e = Error(
        'Этот браузер уже участвует под именем «' +
          existing +
          '». Нажмите «Вернуться» или откройте игру в другом профиле для второго игрока.',
      );
      e.resume = true;
      throw e;
    }
    if (!existing) {
      if (!name) throw Error('Введите имя');
      if (!/^[a-zа-яё0-9 _-]{1,20}$/iu.test(name))
        throw Error('Для имени используйте буквы, цифры, пробел, дефис или подчёркивание');
      const change = {
        ['players/' + this.uid]: name,
        ['names/n' + name.toLowerCase()]: this.uid,
        count: firebase.database.ServerValue.increment(1),
      };
      if (create) {
        change.host = this.uid;
        change.control = true;
      }
      for (let attempt = 0; ; attempt++) {
        try {
          await board.update(change);
          break;
        } catch (e) {
          if (!isPermissionError(e)) throw e;
          if (create) {
            e.collision = true;
            throw e;
          }
          const reason = await this.explainRefusal(board, name);
          if (reason) throw Error(reason);
          if (attempt)
            throw Error(
              'Не удалось подтвердить вход. Обновите страницу и повторите попытку в том же браузере.',
            );
          await new Promise((resolve) => setTimeout(resolve, 500));
          if ((await member.get()).exists()) break;
        }
      }
    }
    localStorage.setItem('lastRoom', code);
    const online = board.child('online/' + this.uid);
    const markOffline = () =>
      board.onDisconnect().update({
        ['online/' + this.uid + '/' + this.link.key]: null,
        ['gone/' + this.uid]: firebase.database.ServerValue.TIMESTAMP,
      });
    this.db.ref('.info/connected').on('value', async (snap) => {
      if (!snap.val() || this.leaving) return;
      const link = online.push();
      this.link = link;
      try {
        await markOffline();
        if (!this.leaving)
          await board.update({
            ['online/' + this.uid + '/' + link.key]: true,
            ['gone/' + this.uid]: null,
          });
      } catch (e) {
        if (!this.leaving) onError(e);
      }
    });
    this.cleanupArmed = false;
    const watch = (value) => {
      const solo = value?.host === this.uid && value.count === 1 && value.step == null;
      if (solo && !this.cleanupArmed) {
        this.cleanupArmed = true;
        this.base
          .onDisconnect()
          .remove()
          .catch(() => {
            this.cleanupArmed = false;
          });
      }
      if (!solo && this.cleanupArmed) {
        this.cleanupArmed = false;
        // Cancelling the parent disconnect also clears the presence removal.
        this.base
          .onDisconnect()
          .cancel()
          .then(() => this.link && markOffline())
          .catch(onError);
      }
    };
    this.db.ref('.info/connected').on('value', (snap) => {
      if (!snap.val()) this.cleanupArmed = false;
      else if (this.latest) watch(this.latest);
    });
    this.renderBoard = render;
    board.on(
      'value',
      (snap) => {
        const value = snap.val();
        this.latest = value;
        if (this.leaving) return;
        watch(value);
        if (value && !this.ballotPending) render(value);
        this.scheduleSuccession(value, onError);
      },
      (e) => {
        if (!this.leaving) onError(e);
      },
    );
  }

  scheduleSuccession(value, onError, retry = false) {
    clearTimeout(this.succession);
    this.succession = null;
    if (this.leaving || !value?.control || value.online?.[value.host] || !value.online?.[this.uid])
      return;
    const since = value.gone?.[value.host];
    if (!since) {
      // A client running the previous release may not have registered a timestamp.
      this.board
        .child('gone/' + value.host)
        .set(firebase.database.ServerValue.TIMESTAMP)
        .catch((e) => {
          if (e.code !== 'PERMISSION_DENIED') onError(e);
        });
      return;
    }
    const rank = Object.keys(value.online).sort().indexOf(this.uid);
    const delay = since + hostGraceMs - Date.now() - (this.offset || 0);
    this.succession = setTimeout(
      async () => {
        const current = this.latest;
        if (
          this.leaving ||
          !current?.online?.[this.uid] ||
          current.host !== value.host ||
          current.online[current.host] ||
          current.gone?.[current.host] !== since
        )
          return;
        try {
          await this.updateBallot({ host: this.uid });
        } catch (e) {
          if (e.code !== 'PERMISSION_DENIED') onError(e);
        }
        // A server clock correction or another pending update can defer a claim.
        if (this.latest?.host === value.host) this.scheduleSuccession(this.latest, onError, true);
      },
      Math.max(retry ? 1500 : 100, delay + 100) + rank * 100,
    );
  }

  async leave(room) {
    this.leaving = true;
    clearTimeout(this.succession);
    try {
      if (room.step == null) {
        if (room.host === this.uid) {
          if (room.count > 1) return;
          await this.base.remove();
        } else {
          const name = room.players[this.uid];
          await this.board.update({
            ['players/' + this.uid]: null,
            ['gone/' + this.uid]: null,
            ['online/' + this.uid]: null,
            ['names/n' + name.toLowerCase()]: null,
            count: firebase.database.ServerValue.increment(-1),
          });
        }
      }
      localStorage.removeItem('lastRoom');
    } catch (e) {
      this.leaving = false;
      throw e;
    }
  }

  async rematch(room) {
    const update = {
      'board/match': (room.match || 0) + 1,
      pool: null,
      vault: null,
      claims: null,
      owners: null,
    };
    for (const field of Object.keys(room)) {
      if (!['host', 'count', 'players', 'names', 'match', 'control', 'online', 'gone'].includes(field))
        update['board/' + field] = null;
    }
    await this.saveWithExpiry(this.base, update, null);
  }
  async skip(turn, key) {
    const update = { ['moves/' + turn.round + '/' + turn.key]: { key, skip: true } };
    if (key !== 'pass' && !this.latest.releases?.[turn.uid]?.[key])
      update['releases/' + turn.uid + '/' + key] = { round: turn.round, turn: turn.key };
    return this.updateBallot(update);
  }
  async start(deal, room) {
    deal.settings.firstHost = room.host;
    deal.settings.bag = 'c' + deal.settings.labels.indexOf('Багаж');
    await this.base.update({
      pool: deal.pool,
      vault: deal.vault,
      'board/settings': deal.settings,
      'board/step': 0,
      'board/queues/r0': dayQueue(playerOrder(room), deal.settings, 0),
    });
  }
  // RTDB emits speculative local snapshots before it accepts a write. Never
  // start a new round or publish final hands based on an unconfirmed ballot.
  async updateBallot(update) {
    if (this.ballotPending) return;
    this.ballotPending = true;
    try {
      if (update.ended) await this.saveWithExpiry(this.board, update, update.ended);
      else await this.board.update(update);
    } finally {
      this.ballotPending = false;
      if (this.latest) this.renderBoard(this.latest);
    }
  }

  explore(round, door) {
    return this.updateBallot({ ['picks/' + round]: door, ['discovered/' + door]: round });
  }
  play(step, key, text, target) {
    return this.updateBallot({
      ['events/' + this.uid + '/' + key]: {
        step,
        text,
        target,
        at: firebase.database.ServerValue.TIMESTAMP,
      },
    });
  }
  async advance(room, force = false) {
    if (room.settings.schedule) {
      const current = standings(room),
        voting = room.step % 2 === 1;
      const key = 'r' + Math.floor(room.step / 2);
      const update = { step: room.step + 1 };
      if (tableState(room).pending.length) throw Error('Дождитесь открытия карт');
      if (voting) {
        const votes = room.votes?.[key] || {};
        if (force) {
          if (!current.eligible.some((id) => current.candidates.includes(votes[id])))
            throw Error('Нужен хотя бы один голос');
          update['partial/' + key] = true;
          room = { ...room, partial: { ...room.partial, [key]: true } };
        } else if (
          !current.eligible.every((id) => current.candidates.includes(votes[id]) && votes[id] !== id)
        )
          throw Error('Дождитесь всех голосов');
        if (room.revisions?.[key]) update['confirmed/' + key] = room.revisions[key];
        update['draws/' + key] = firebase.database.ServerValue.TIMESTAMP;
      } else {
        if (force) update['cut/' + key] = true;
        if (!room.settings.schedule[current.day]) update.step++;
      }
      const next = standings({ ...room, step: update.step });
      if (next.alive.length <= room.settings.seats)
        update.ended = firebase.database.ServerValue.TIMESTAMP;
      else if (voting && next.day === current.day) update.step++;
      const id = 'r' + Math.floor(update.step / 2);
      if (update.step % 2)
        update['ballots/' + id] = Object.fromEntries(next.candidates.map((uid) => [uid, true]));
      else if (!update.ended) update['queues/' + id] = dayQueue(next.alive, room.settings, next.day);
      try {
        return await this.updateBallot(update);
      } catch (e) {
        if (voting && e.code === 'PERMISSION_DENIED')
          throw Error('Голосование изменилось. Проверьте голоса и повторите подсчёт.');
        throw e;
      }
    }
    const step = room.step + 1,
      update = { step };
    if (step % 2 === 0) {
      const key = 'r' + (step / 2 - 1);
      const { alive, history } = standings(room);
      const votes = room.votes?.[key] || {};
      if (!voters(alive, history).every((id) => alive.includes(votes[id]) && votes[id] !== id))
        throw Error('Дождитесь всех голосов');
      // Bind the new queue to the same ballot revision the host counted.
      if (room.revisions?.[key]) update['confirmed/' + key] = room.revisions[key];
      update['queues/r' + step / 2] = makeQueue(standings({ ...room, step }).alive, [], step / 2);
    }
    try {
      await this.updateBallot(update);
    } catch (e) {
      if (step % 2 === 0 && e.code === 'PERMISSION_DENIED')
        throw Error('Голосование изменилось. Проверьте голоса и повторите подсчёт.');
      throw e;
    }
  }

  async withdrawVote(round) {
    // Atomically invalidate a pending tally, including when several players withdraw together.
    try {
      await this.updateBallot({
        ['votes/r' + round + '/' + this.uid]: null,
        ['revisions/r' + round]: firebase.database.ServerValue.increment(1),
      });
    } catch (e) {
      if (e.code === 'PERMISSION_DENIED') throw Error('Голосование уже закрыто или голос отменён.');
      throw e;
    }
  }

  move(turn, key, text, target) {
    const move = { key };
    if (text !== undefined) move.text = text;
    if (target !== undefined) move.target = target;
    const update = { ['moves/' + turn.round + '/' + turn.key]: move };
    if (this.latest.settings.strictTurns && key.startsWith('c'))
      update['revealed/' + this.uid + '/' + key] = turn.key;
    if (key.startsWith('a')) update['used/' + this.uid + '/' + key] = turn.round + '_' + turn.key;
    return this.board.update(update);
  }

  // Only the owner can claim a hidden card. The host can resolve a committed reveal.
  async pick(cat, count, uid = this.uid) {
    const path = 'claims/' + uid + '/' + cat;
    const claim = this.base.child(path);
    let slot = (await claim.get()).val();
    const remaining = Array.from({ length: count }, (_, i) => String(i));
    while (slot === null && remaining.length) {
      const candidate = remaining.splice(Math.floor(random() * remaining.length), 1)[0];
      try {
        await this.base.update({ [path]: candidate, ['owners/' + cat + '/' + candidate]: uid });
        slot = candidate;
      } catch (e) {
        if (e.code !== 'PERMISSION_DENIED') throw e;
        slot = (await claim.get()).val();
      }
    }
    if (slot === null) throw Error('Раздача прервана, обновите страницу');
    return (await this.base.child('pool/' + cat + '/' + slot).get()).val();
  }

  vote(round, candidate) {
    const update = { ['votes/r' + round + '/' + this.uid]: candidate };
    if (this.latest.settings.firstHost)
      update['revisions/r' + round] = firebase.database.ServerValue.increment(1);
    return this.updateBallot(update);
  }
}
const firebaseManager = new FirebaseManager();
