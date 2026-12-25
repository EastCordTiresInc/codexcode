(() => {
  const host = document.querySelector('[data-video-facade]');
  if (!host) return;

  host.addEventListener('click', () => {
    const iframe = document.createElement('iframe');
    iframe.src = 'https://www.youtube.com/embed/Ng1cNYPIQsY?autoplay=1';
    iframe.title = 'EastCord Tires mobile tire service video';
    iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
    iframe.allowFullscreen = true;
    host.replaceWith(iframe);
  });
})();
