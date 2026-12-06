import "./styles.css";
import { current, native } from "./core/native";
import { settings } from "./core/settings";
import { startAutoSync } from "./core/autosync";
import { backgroundUpdateCheck } from "./core/updater";
import { App, loadWorkspace } from "./ui/app";
import { toast } from "./ui/toast";

// Matikan menu klik-kanan bawaan WebView di shell (panel AI tidak terpengaruh).
document.addEventListener("contextmenu", (e) => {
  const t = e.target as HTMLElement;
  if (!t.closest("textarea, input, .md")) e.preventDefault();
});

void (async () => {
  const info = await native.windowInfo();
  current.window = info.id;
  current.profile = info.profile;
  await settings.load();
  const ws = await loadWorkspace();
  new App(document.getElementById("app")!, ws);
  const notify = (msg: string) => toast(msg, 8000);
  window.setTimeout(() => void backgroundUpdateCheck(notify), 15_000);
  startAutoSync(notify);
})();
