// 説明書の画面写真を撮る。build.sh shots から呼ばれる。
//   node --experimental-websocket shots.mjs <複製を置いたフォルダ> <写真を置くフォルダ> <場面> [<場面> …]
// 場面ごとに、ヘッドレスの Chrome を 1 つ立てて、台本（scenes.js）が終わるのを待ってから撮る。
// 時計は早回ししない（保存先の IndexedDB や、同じ記録をほかのタブでひらかないための鍵は、早回しの時計では進まない）。
// 60 秒の記録を実時間で待つので、いくつかを同時に動かす。
import { spawn } from "node:child_process";
import { writeFileSync, rmSync } from "node:fs";

const [work, out, ...scenes] = process.argv.slice(2);
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PARALLEL = Number(process.env.PARALLEL || 6);
const LIMIT_MS = 240000;   // 1 つの場面に待つ長さの上限
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function shoot(scene, index) {
  const port = 9400 + index, profile = `${work}/profile-${scene}`;
  rmSync(profile, { recursive: true, force: true });
  // 写真は 1920×1200（1280×800 の 1.5 倍。下で決める）。2 倍だと PDF が大きくなりすぎる
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`, "--window-size=1280,800", "--force-device-scale-factor=1.5", "about:blank"], { stdio: "ignore" });
  let ws, id = 0;
  const pending = new Map();
  const send = (method, params = {}) => new Promise(resolve => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
  try {
    let target;
    for (let i = 0; i < 75 && !target; i++) {
      await sleep(200);
      try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(one => one.type === "page"); } catch (error) { /* まだ立ち上がっていない */ }
    }
    if (!target) throw new Error("Chrome につながりませんでした");
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise(resolve => ws.addEventListener("open", resolve));
    ws.addEventListener("message", event => { const m = JSON.parse(event.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } });
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1.5, mobile: false });   // 写真は 1920×1200
    await send("Emulation.setFocusEmulationEnabled", { enabled: true });   // かくれたタブあつかいで、タイマーがおそくならないように
    await send("Page.navigate", { url: `file://${work}/app.html#scene=${scene}` });
    const started = Date.now();
    for (;;) {
      await sleep(500);
      const r = await send("Runtime.evaluate", { expression: "document.documentElement.dataset.sceneDone || ''" });
      if (r && r.result && r.result.value === scene) break;
      if (Date.now() - started > LIMIT_MS) throw new Error("台本が終わりませんでした");
    }
    const shot = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${out}/shot-${scene}.png`, Buffer.from(shot.data, "base64"));
    console.log(`撮影: shot-${scene}.png`);
  } finally {
    chrome.kill();
  }
}

let next = 0, failed = 0;
await Promise.all(Array.from({ length: Math.min(PARALLEL, scenes.length) }, async () => {
  while (next < scenes.length) {
    const index = next++, scene = scenes[index];
    try { await shoot(scene, index); } catch (error) { failed++; console.error(`撮れませんでした: ${scene}（${error.message}）`); }
  }
}));
process.exit(failed ? 1 : 0);
