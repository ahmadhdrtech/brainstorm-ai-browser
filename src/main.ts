import "./styles.css";
import { current, native } from "./core/native";
import { settings } from "./core/settings";
import { App, loadWorkspace } from "./ui/app";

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
})();
