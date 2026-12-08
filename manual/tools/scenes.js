// 説明書の画面写真を撮るための台本。URL の #scene=名前 で場面を選ぶ。
// アプリの画面を、子どもが使うのと同じ順番でボタンを押して進める。アプリ本体（index.html）では使わない。
// 進み方は、トップページ（測るものを選ぶ）→「測定へ →」→「設定」のダイアログ →「始める」→ 測る画面 →「記録を始める」。
(() => {
  "use strict";

  const scene = new URLSearchParams(location.hash.slice(1)).get("scene") || "home";
  const $ = id => document.getElementById(id);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const tile = key => document.querySelector(`.tile[data-key="${key}"]`);
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  const blur = () => { if (document.activeElement) document.activeElement.blur(); };

  // ---- にせものの測定室のサーバー（logdb.699.jp には通信しない） ----
  // 測定室を作る・ID でさがす・参加する・送る・公開する、に、それらしい返事をする
  (() => {
    const real = window.fetch.bind(window);
    const rooms = {};   // ID（6 桁）→ {roomId, name}
    const codes = ["334531", "120884", "905217", "467102"];
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    window.fetch = async (input, init = {}) => {
      const url = String(input && input.url ? input.url : input);
      if (!/^https:\/\/logdb\.699\.jp/.test(url)) return real(input, init);
      const method = init.method || "GET", path = url.replace(/^https:\/\/logdb\.699\.jp/, "");
      const body = init.body ? JSON.parse(init.body) : {};
      if (method === "POST" && path === "/streams") return json({ streamId: "manualstream", token: "t", now: Date.now() }, 201);
      if (method === "POST" && /\/rooms$/.test(path)) {
        const n = Object.keys(rooms).length, code = codes[n % codes.length];
        rooms[code] = { roomId: `manualroom${n + 1}`, name: body.name };
        return json({ roomId: rooms[code].roomId, name: body.name, public: false, share: body.share !== false, code, ownerToken: `o${n}`, now: Date.now() }, 201);
      }
      if (/\/rooms\/code\//.test(path)) {
        const room = rooms[path.split("/").pop()];
        return room ? json({ name: room.name, public: false }) : json({ error: "bad_code", message: "その測定室 ID はありません" }, 404);
      }
      if (method === "POST" && /\/join$/.test(path)) {
        const room = rooms[body.code];
        return room ? json({ roomId: room.roomId, name: room.name, public: false, now: Date.now() }) : json({ error: "bad_code", message: "その測定室 ID はありません" }, 404);
      }
      if (method === "PATCH" && /^\/rooms\//.test(path)) return json({ room: { public: Boolean(body.public) } });
      if (method === "POST" && /\/push$/.test(path)) return json({ ackSeq: body.rows && body.rows.length ? body.rows[body.rows.length - 1][0] : 0, now: Date.now(), room: null, roomEnd: null });
      if (/\/memos/.test(path)) return json({ session: "", memos: [], photos: [] });
      return json({ ok: true, now: Date.now() });
    };
  })();

  // グラフの上の位置（左からの割合 0〜1）でマウスの操作をまねる
  function pointer(type, ratio) {
    const canvas = $("chartCanvas");
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: "mouse",
      clientX: rect.left + rect.width * ratio, clientY: rect.top + rect.height * 0.45
    }));
  }
  function tap(ratio) { pointer("pointerdown", ratio); pointer("pointerup", ratio); }
  function drag(from, to) {
    pointer("pointerdown", from);
    pointer("pointermove", (from + to) / 2);
    pointer("pointermove", to);
    pointer("pointerup", to);
  }
  async function memo(ratio, text) {
    tap(ratio);
    await wait(100);
    $("memoInput").value = text;
    $("memoSave").click();
    await wait(100);
  }
  const leaveChart = () => $("chartCanvas").dispatchEvent(new PointerEvent("pointerleave"));   // マウスをグラフの外へ

  // 写真のある記録の番号と、記録の件数。表の行から読むので、いちど表に切りかえる（行は表を出しているときにだけ作られる）
  const rows = () => [...document.querySelectorAll("#tableBody tr")];
  async function photoRows() {
    $("tableViewBtn").click();
    await wait(200);
    return { total: rows().length, seqs: rows().filter(tr => tr.querySelector(".row-photo")).map(tr => Number(tr.dataset.seq)) };
  }
  // 番号 seq の記録の、グラフの上での位置（左からの割合）。線を描く幅は、下のスクロールバーと同じ。見えているのは新しいほうの 120 件
  function ratioOf(seq, total) {
    const shown = Math.min(total, 120);
    const bar = $("chartScroll").getBoundingClientRect(), rect = $("chartCanvas").getBoundingClientRect();
    return (bar.left + (seq - 1 - (total - shown)) / (shown - 1) * bar.width - rect.left) / rect.width;
  }

  // トップページが使えるようになるまで待つ（保存先をひらき終わるまでは、選ぶ枠を押せない）
  async function ready() {
    for (let i = 0; i < 400 && $("chooseView").inert; i++) await wait(50);
    await wait(300);
  }
  async function connect() {
    $("connectBtn").click();
    await wait(1500);
  }
  // トップページで選んで「測定へ →」。「設定」のダイアログが出る
  async function toSetup(keys) {
    await ready();
    keys.forEach(key => tile(key).click());
    await wait(200);
    $("chooseGo").click();
    await wait(300);
  }
  // 「設定」のダイアログで「カメラの写真も残す」を ON にして、写真の周期を選ぶ
  async function photoOn(value) {
    $("startPhotoOn").click();
    await wait(600);
    $("startPhotoMode").value = value;
  }
  // 「始める」で測る画面に行き、「記録を始める」を押す（「始める」だけでは、記録は始まらない）。
  // にせもののデバイスは、つないでから 14〜40 秒が「手でにぎっている」あいだなので、始める直前につなぐ
  async function begin() {
    await connect();
    $("startOk").click();
    await wait(400);
    $("recordBtn").click();
    await wait(100);
  }
  // 60 秒ぶん記録して止める（残すかは、測る画面を出るときに聞かれる）
  async function finish() {
    await wait(60000);
    $("recordBtn").click();
    await wait(3000);   // 「記録を止めました」が消えるまで
  }
  // 選んで → 設定 → 始める → 60 秒 → 止めて残す
  async function measure(keys, setup) {
    await toSetup(keys);
    if (setup) await setup();
    await begin();
    await finish();
  }
  // 一覧に戻る。「記録を、残しますか？」には「残す」
  async function goHome() {
    $("homeBtn").click();
    await wait(300);
    if ($("keepDialog").open) $("keepOk").click();
    await wait(600);
  }

  const scenes = {
    // トップページ（つないだところ。タイルに今の値が出ている）
    async home() { await ready(); await connect(); await wait(2500); },

    // つなぐ前のトップページ
    async start() { await ready(); },

    // 温度と湿度を選んだところ
    async pick() {
      await ready();
      await connect();
      tile("temperature").click();
      tile("humidity").click();
      await wait(2500);
      blur();
    },

    // 「設定」のダイアログ（カメラの写真を残す、にしたところ）
    async setup() {
      await ready();
      await connect();
      tile("temperature").click();
      await wait(200);
      $("chooseGo").click();
      await wait(300);
      await photoOn("10000");
      await wait(800);
      blur();
    },

    // 記録しているとちゅう（build.sh がこの場面は早めに撮る）
    async recording() {
      await toSetup(["temperature"]);
      await begin();
      await wait(26000);
    },

    // 記録して、メモを 2 つ書いたところ
    async graph() {
      await measure(["temperature"]);
      await memo(0.26, "手でにぎった");
      await memo(0.68, "手をはなした");
      leaveChart();
    },

    // 記録を止めてから「← 一覧」を押したところ（残すか、消すか）
    async keep() {
      await toSetup(["temperature"]);
      await begin();
      await wait(60000);
      $("recordBtn").click();
      await wait(300);
      $("homeBtn").click();
      await wait(300);
      blur();
    },

    async hover() {
      await scenes.graph();
      pointer("pointermove", 0.52);
    },

    async memo() {
      await measure(["temperature"]);
      tap(0.26);
      await wait(100);
      $("memoInput").value = "手でにぎった";
    },

    // メモに写真をつける。写真を残す設定で始め、にぎっているとちゅうで止めて、新しいほうの記録を押して「写真を撮る」
    async memophoto() {
      await toSetup(["temperature"]);
      await photoOn("auto");
      await begin();
      await wait(22000);
      $("recordBtn").click();
      await wait(300);
      if ($("keepDialog").open) $("keepOk").click();
      await wait(300);
      tap(0.62);
      await wait(100);
      $("memoCam").click();
      await wait(500);
      $("memoInput").value = "手でにぎった";
    },

    // 写真を「10秒ごと」に残す設定で記録する。写真を撮った時刻は、グラフの下の帯に黒い印がつく
    async photos() {
      await measure(["temperature"], () => photoOn("10000"));
      await memo(0.36, "手でにぎった");
      leaveChart();
    },

    // 写真のある記録（にぎっているとちゅうの 3 枚目）にマウスを乗せる
    async photohover() {
      await scenes.photos();
      const { total, seqs } = await photoRows();
      $("chartViewBtn").click();
      await wait(200);
      pointer("pointermove", ratioOf(seqs[2], total));
      await wait(300);
    },

    // 表で、カメラの印にマウスを乗せる
    async phototable() {
      await scenes.photos();
      const { seqs } = await photoRows();
      const row = rows().find(tr => Number(tr.dataset.seq) === seqs[2]);
      // 表を動かすと、浮かんだ写真は消える（アプリが scroll のイベントで消す）。早回しのあいだは画面の描き直しが無く、
      // 台本で動かしたぶんのイベントが撮る瞬間に届いて写真が消えてしまうので、この場面ではアプリに届かないようにする
      const wrap = $("tableWrap");
      window.addEventListener("scroll", event => { if (event.target === wrap) event.stopPropagation(); }, true);
      wrap.scrollTop = Math.max(0, row.offsetTop - 150);
      await wait(200);
      row.querySelector(".row-photo").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      await wait(500);
    },

    async select() {
      await scenes.graph();
      drag(0.3, 0.7);
    },

    async table() {
      await scenes.graph();
      $("tableViewBtn").click();
      await wait(200);
      // メモを書いた行が見えるところまで表を動かす
      const row = rows().find(tr => tr.querySelector(".memo-input") && tr.querySelector(".memo-input").value);
      if (row) $("tableWrap").scrollTop = Math.max(0, row.offsetTop - 120);
    },

    // 温度と湿度を同時に測る（並べる）
    async compare() {
      await measure(["temperature", "humidity"]);
      if ($("layoutStack")) $("layoutStack").click();
    },

    // 3 つ（温度・湿度・照度）を重ねる。目もりが 左・右・一番右 に出る
    async overlay() {
      await measure(["temperature", "humidity", "brightness"]);
      $("layoutOverlay").click();
    },

    // 測っているとちゅうで「＋ センサーを足す」を押したところ
    async addsensor() {
      await measure(["temperature"]);
      $("addSensorBtn").click();
      await wait(2500);
      tile("humidity").click();
      await wait(300);
      blur();
    },

    // トップページの「これまでの記録」（記録が 2 つ）と、測定室（2 つ作ったところ）
    async list() {
      await measure(["temperature"]);
      await memo(0.26, "手でにぎった");
      await goHome();
      tile("temperature").click();
      tile("humidity").click();
      $("chooseGo").click();
      await wait(300);
      $("startOk").click();
      await wait(400);
      $("recordBtn").click();
      await wait(8000);
      $("recordBtn").click();
      await wait(300);
      if ($("keepDialog").open) $("keepOk").click();
      await goHome();
      for (const name of ["6年1組", "6年2組"]) {
        $("homeRoomBtn").click();
        $("homeRoomName").value = name;
        $("homeRoomGo").click();
        await wait(600);
      }
      const box = document.querySelector("#homeList input[type=checkbox]");
      if (box) box.click();
      await wait(300);
      blur();
      window.scrollTo(0, document.documentElement.scrollHeight);   // 下半分（これまでの記録・測定室）を写す
    },

    // 「調べる」: 記録とメモを AI（mock.js のにせもの）に調べてもらったところ
    async ask() {
      await scenes.graph();
      $("askBtn").click();
      await wait(300);
      $("askInput").value = "このグラフから、どんなことが分かる？";   // 開いただけでは AI に聞かない。質問を書いて「聞く」
      $("askForm").requestSubmit();
      await wait(1200);
      $("askLog").scrollTop = 0;
      $("askInput").value = "どうして、手をはなすと下がるの？";
      blur();
    },

    // つないで使うセンサー（水温）のタイルを押したときの案内
    async water() {
      await ready();
      await connect();
      tile("waterTemperature").click();
      await wait(300);
      blur();   // リンクの枠（フォーカス）を消す
    },

    // 「設定」のダイアログで、測定室を選んだところ（先生が作った「6年1組」。端末の名前を書く）
    async roomsetup() {
      await ready();
      await connect();
      for (const name of ["6年1組", "6年2組"]) {
        $("homeRoomBtn").click();
        $("homeRoomName").value = name;
        $("homeRoomGo").click();
        await wait(600);
      }
      tile("temperature").click();
      await wait(200);
      $("chooseGo").click();
      await wait(300);
      $("startRoomSel").value = "334531";
      fire($("startRoomSel"), "change");
      await wait(300);
      $("startDev").value = "1班";
      fire($("startDev"), "input");
      blur();
    },

    // 「リモートで見る」: QR コードと URL が出たところ
    async remote() {
      await toSetup(["temperature"]);
      await begin();
      await wait(30000);
      $("remoteBtn").click();
      await wait(300);
      $("remoteStart").click();
      await wait(2500);
      $("remoteUrl").value = "https://log.699.jp/room.html?room=k3f8a2m9x1pq";   // 写真には、公開している場所の URL の形を出す
      blur();
    }
  };

  // 色が変わるとちゅうで撮られないように、動きのある見た目を止める
  const still = document.createElement("style");
  still.textContent = "*, *::before, *::after { transition: none !important; animation: none !important; }"
    + " .cam-view.is-shot::after { display: none !important; }";   // 写真を撮った合図（白く光る）が、動きを止めると白いまま残るので消す
  document.head.appendChild(still);

  window.addEventListener("load", async () => {
    await wait(300);
    await (scenes[scene] || scenes.home)();
    await wait(6000);   // 「接続しました」などのお知らせが消えるのを待つ
    document.documentElement.dataset.sceneDone = scene;
  });
})();
