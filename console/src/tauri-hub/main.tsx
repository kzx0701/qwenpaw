import { createRoot } from "react-dom/client";
import ConnectPage from "./ConnectPage";

/**
 * 「新小蝶 Hub」桌面客户端 bootstrap 入口。
 *
 * 浏览器里没有 Tauri 的 invoke 桥接，直接打开会白屏 —— 这与主桌面版的
 * bootstrap 行为一致（它们都是只为 Tauri 打包服务的壳页面）。
 */

window.addEventListener("dragover", (event) => event.preventDefault());
window.addEventListener("drop", (event) => event.preventDefault());

createRoot(document.getElementById("root")!).render(<ConnectPage />);
