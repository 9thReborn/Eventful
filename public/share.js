// Share page buttons. A separate file because the Content-Security-Policy only allows scripts
// served from this origin (no inline <script>).
"use strict";

// Native share sheet on phones (Web Share API): shows the user's own apps (WhatsApp, Instagram,
// Messages, ...). Only shown where the browser supports it.
const nativeButton = document.getElementById("share-native");
if (navigator.share && nativeButton) {
  nativeButton.hidden = false;
  nativeButton.addEventListener("click", () => {
    const { url, title, text } = nativeButton.dataset;
    navigator.share({ url, title, text }).catch(() => {}); // the user closed the sheet: nothing to do
  });
}

const copyButton = document.getElementById("copy-link");
copyButton?.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(copyButton.dataset.url);
    copyButton.textContent = "Link copied ✓";
  } catch {
    window.prompt("Copy this link:", copyButton.dataset.url); // e.g. clipboard blocked on plain http
  }
  setTimeout(() => (copyButton.textContent = "Copy link"), 2000);
});
