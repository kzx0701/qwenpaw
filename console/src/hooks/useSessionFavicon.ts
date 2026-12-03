import { useLayoutEffect } from "react";

const faviconLogo =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="32" viewBox="0 0 32 32">' +
  '<path d="M16 14.5C12.5 8 5.2 5.5 3.6 9.4C2.1 13.1 6.7 17.5 12.2 17.8C7.6 19.6 5.6 24 8.5 26.2C11.4 28.4 14.8 24.4 16 19.5C17.2 24.4 20.6 28.4 23.5 26.2C26.4 24 24.4 19.6 19.8 17.8C25.3 17.5 29.9 13.1 28.4 9.4C26.8 5.5 19.5 8 16 14.5Z" fill="#2f6cff"/>' +
  '<rect x="14.7" y="10" width="2.6" height="13" rx="1.3" fill="#172542"/>' +
  "</svg>";

export function useSessionFavicon(running: boolean, unread: boolean) {
  useLayoutEffect(() => {
    if (!running && !unread) return;

    const existing =
      document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const icon = existing ?? document.createElement("link");
    const originalHref = icon.getAttribute("href");
    const originalType = icon.getAttribute("type");
    const color = running ? "#00a5fb" : "#52c41a";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${faviconLogo}<circle cx="26" cy="6" r="5" fill="${color}" stroke="white" stroke-width="1.5"/></svg>`;
    icon.rel = "icon";
    icon.type = "image/svg+xml";
    icon.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    if (!existing) document.head.appendChild(icon);

    return () => {
      if (!existing) {
        icon.remove();
        return;
      }
      if (originalHref === null) icon.removeAttribute("href");
      else icon.setAttribute("href", originalHref);
      if (originalType === null) icon.removeAttribute("type");
      else icon.setAttribute("type", originalType);
    };
  }, [running, unread]);
}
