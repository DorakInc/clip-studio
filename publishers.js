/*
 * Publishers: one entry per network where a clip can be posted.
 *
 * Each publisher has the same shape, so TikTok and Instagram can be plugged in
 * later without touching app.js:
 *
 *   {
 *     id: "tiktok",
 *     label: "TikTok",
 *     ready: false,                 // true once the backend is configured
 *     async publish(clip) { ... }   // clip = { blob, fileName, caption, hashtags, source }
 *   }
 *
 * Why a backend is needed for the next version:
 *  - TikTok (Content Posting API): needs a TikTok developer app, OAuth sign-in
 *    and a client secret that must never sit in the browser. Until TikTok audits
 *    the app, posts are forced to private (SELF_ONLY).
 *  - Instagram (Graph API, Reels): needs a Creator or Business account linked to
 *    a Facebook Page and a Meta app. Instagram downloads the video from a PUBLIC
 *    URL, so the backend must host the rendered file first.
 *
 * Plan: a small server (Node) exposes POST /api/publish/:network that receives
 * the clip, stores it, and calls the network's API with the saved tokens.
 * Then publish() below only does:
 *
 *   const form = new FormData();
 *   form.append("video", clip.blob, clip.fileName);
 *   form.append("caption", clip.caption);
 *   const r = await fetch(`${API_BASE}/api/publish/${this.id}`, { method: "POST", body: form });
 */
window.PUBLISHERS = [
  {
    id: "tiktok",
    label: "TikTok",
    ready: false,
    async publish(clip) {
      throw new Error("La publication TikTok n'est pas encore branchée.");
    },
  },
  {
    id: "instagram",
    label: "Instagram",
    ready: false,
    async publish(clip) {
      throw new Error("La publication Instagram n'est pas encore branchée.");
    },
  },
];
