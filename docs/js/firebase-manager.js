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
    board.on(
      'value',
      (snap) => {
        const value = snap.val();
        this.latest = value;
        if (this.leaving) return;
        watch(value);
        if (value) render(value);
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
      'board/settings': deal.settings,
      'board/step': 0,
      'board/queues/r0': makeQueue(playerOrder(room), deal.settings.required),
    });
  }
  async advance(room) {
    const step = room.step + 1,
      update = { step };
    if (step % 2 === 0)
      update['queues/r' + step / 2] = makeQueue(standings({ ...room, step }).alive, [], step / 2);
    await this.board.update(update);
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

  submit(kind, round, value) {
    return this.base.child('board/' + kind + '/r' + round + '/' + this.uid).set(value);
  }
}
const firebaseManager = new FirebaseManager();
