/*
 * TaskFlow for WhatsApp Web 2.0: WA-JS's settings, set in WhatsApp Web's own
 * page just before vendor/wa-js.js loads (WA-JS reads window.WPPConfig once,
 * when it starts). Runs only when an administrator switched on "Read all
 * chats" (the background worker registers these scripts then).
 *
 *   - no Google Analytics (WA-JS reports to it unless told not to);
 *   - no device name (WA-JS can rename the linked device the phone shows);
 *   - no live-location checks after a reload;
 *   - status updates handled as WhatsApp handles them.
 */
(function config() {
  if (window.WPPConfig && window.WPPConfig.__taskflow) return;
  window.WPPConfig = {
    __taskflow: true,
    disableGoogleAnalytics: true,
    googleAnalyticsId: null,
    googleAnalyticsUserProperty: {},
    deviceName: false,
    liveLocationLimit: 0,
    linkPreviewApiServers: null,
    poweredBy: null,
    sendStatusToDevice: false,
    syncAllStatus: true,
  };
}());
