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
    this.db.ref('.info/connected').on('value', (s) => {
      document.getElementById('offline').hidden = s.val();
    });
  }

  async enter(code, name, create, render, onError) {
    if (!/^[A-HJ-NP-Z2-9]{4}$/.test(code)) throw Error('Укажите код из 4 знаков');
    this.base = this.db.ref('rooms/' + code);
    const board = this.base.child('board');
    this.board = board;
    name = name.normalize('NFKC').trim().replace(/\s+/gu, ' ');
    const member = board.child('players/' + this.uid);
    if (create || !(await member.get()).exists()) {
      if (!name) throw Error('Введите имя');
      if (!/^[a-zа-яё0-9 _-]{1,20}$/iu.test(name))
        throw Error('Для имени используйте буквы, цифры, пробел, дефис или подчёркивание');
      const change = {
        ['players/' + this.uid]: name,
        ['names/n' + name.toLowerCase()]: this.uid,
        count: firebase.database.ServerValue.increment(1),
      };
      if (create) change.host = this.uid;
      try {
        await board.update(change);
      } catch (e) {
        if (e.code !== 'PERMISSION_DENIED') throw e;
        if (create) {
          e.collision = true;
          throw e;
        }
        throw Error('Имя занято или вход закрыт. Проверьте код и выберите другое имя.');
      }
    }
    localStorage.setItem('lastRoom', code);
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
        this.base.onDisconnect().cancel().catch(onError);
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
      },
      (e) => {
        if (!this.leaving) onError(e);
      },
    );
  }

  async leave(room) {
    this.leaving = true;
    try {
      if (room.step == null) {
        if (room.host === this.uid) {
          if (room.count > 1) return;
          await this.base.remove();
        } else {
          const name = room.players[this.uid];
          await this.board.update({
            ['players/' + this.uid]: null,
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

  async start(deal, room) {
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
      await this.board.update(update);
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
  async advance(room) {
    if (room.settings.schedule) {
      const current = standings(room),
        voting = room.step % 2 === 1;
      const key = 'r' + Math.floor(room.step / 2);
      const update = { step: room.step + 1 };
      if (tableState(room).pending.length) throw Error('Дождитесь открытия карт');
      if (voting) {
        const votes = room.votes?.[key] || {};
        if (!current.eligible.every((id) => current.candidates.includes(votes[id]) && votes[id] !== id))
          throw Error('Дождитесь всех голосов');
        if (room.revisions?.[key]) update['confirmed/' + key] = room.revisions[key];
        update['draws/' + key] = firebase.database.ServerValue.TIMESTAMP;
      } else if (!room.settings.schedule[current.day]) update.step++;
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
    if (key.startsWith('a')) update['used/' + this.uid + '/' + key] = turn.round + '_' + turn.key;
    return this.board.update(update);
  }

  // Claim a single opaque slot. Neither claims nor owners are publicly listed.
  async pick(cat, count) {
    const path = 'claims/' + this.uid + '/' + cat;
    const claim = this.base.child(path);
    let slot = (await claim.get()).val();
    const remaining = Array.from({ length: count }, (_, i) => String(i));
    while (slot === null && remaining.length) {
      const candidate = remaining.splice(Math.floor(random() * remaining.length), 1)[0];
      try {
        await this.base.update({ [path]: candidate, ['owners/' + cat + '/' + candidate]: this.uid });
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
    return this.updateBallot({ ['votes/r' + round + '/' + this.uid]: candidate });
  }
}
const firebaseManager = new FirebaseManager();
