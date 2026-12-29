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
    if (create) {
      try {
        await board.child('host').set(this.uid);
      } catch (e) {
        if (e.code === 'PERMISSION_DENIED') e.collision = true;
        throw e;
      }
    }
    const member = board.child('players/' + this.uid);
    if (!(await member.get()).exists()) {
      if (!name) throw Error('Введите имя');
      await board.update({
        ['players/' + this.uid]: name,
        count: firebase.database.ServerValue.increment(1),
      });
    }
    localStorage.setItem('lastRoom', code);
    board.on('value', (snap) => render(snap.val()), onError);
  }

  async start(deal) {
    await this.base.update({
      pool: deal.pool,
      'board/settings': deal.settings,
      'board/step': 0,
      'board/started': firebase.database.ServerValue.TIMESTAMP,
    });
  }

  async advance(step) {
    await this.base
      .child('board')
      .update({ step: step + 1, started: firebase.database.ServerValue.TIMESTAMP });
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
