import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

/**
 * 「新小蝶 Hub」桌面客户端的 bootstrap 构建。
 *
 * 与主桌面版（vite.bootstrap.config.ts）的区别：
 *   主桌面版加载本地后端，需要等待 backend ready 再跳转；
 *   Hub 版是纯壳，启动先显示连接页（地址 + 账号密码），
 *   登录成功后才导航到远程 Hub 的 /console。
 *
 * 产物目录独立为 dist-tauri-hub，避免覆盖主桌面版的 dist-tauri。
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");

  return {
    define: {
      VITE_API_BASE_URL: JSON.stringify(env.VITE_API_BASE_URL ?? ""),
      TOKEN: JSON.stringify(env.TOKEN || ""),
      MOBILE: false,
    },
    plugins: [react()],
    css: {
      modules: {
        localsConvention: "camelCase",
        generateScopedName: "[name]__[local]__[hash:base64:5]",
      },
      preprocessorOptions: {
        less: {
          javascriptEnabled: true,
        },
      },
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "../src"),
      },
    },
    build: {
      outDir: "dist-tauri-hub",
      emptyOutDir: true,
      sourcemap: false,
      cssCodeSplit: true,
      rollupOptions: {
        input: {
          index: path.resolve(__dirname, "../tauri-hub.html"),
        },
      },
    },
  };
});
