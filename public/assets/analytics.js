(function () {
  if (location.hostname !== 'hot.hackx64.eu.org') return;

  var measurementId = 'G-E8XZ7PC3GF';
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () {
    window.dataLayer.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', measurementId, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false
  });

  // Google's script is fetched only after the page has finished loading and the
  // phone is idle. From mainland China that connection can hang; started earlier it
  // held the page's load event (and the offline copy, the old-browser check and
  // WeChat's progress bar, which all wait for it).
  function add() {
    var tag = document.createElement('script');
    tag.async = true;
    tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId;
    document.head.appendChild(tag);
  }
  function later() {
    if (window.requestIdleCallback) window.requestIdleCallback(add, {timeout: 4000});
    else setTimeout(add, 1500);
  }
  if (document.readyState === 'complete') later();
  else window.addEventListener('load', later);
}());
