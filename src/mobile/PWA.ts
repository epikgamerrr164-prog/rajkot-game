export function setupPWA(): void {
  const status = document.createElement('div');
  status.id = 'connection-status';
  status.setAttribute('role', 'status');
  const update = () => {
    status.hidden = navigator.onLine;
    status.textContent = 'Offline — cached areas remain available; reconnect for missing city assets.';
  };
  document.body.appendChild(status);
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
  const orientation = document.createElement('div');
  orientation.id = 'orientation-hint';
  orientation.innerHTML = '<span>Rotate your device to landscape for driving and walking.</span><button>Continue</button>';
  orientation.querySelector('button')!.onclick = () => orientation.classList.add('dismissed');
  window.addEventListener('orientationchange', () => orientation.classList.remove('dismissed'));
  document.body.appendChild(orientation);

  const install = document.createElement('button');
  install.id = 'install-game';
  install.textContent = 'Install Rajkot';
  install.hidden = true;
  document.body.appendChild(install);
  type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> };
  let prompt: InstallEvent | null = null;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    prompt = e as InstallEvent;
    install.hidden = false;
  });
  install.onclick = async () => {
    if (!prompt) return;
    await prompt.prompt();
    await prompt.userChoice;
    prompt = null;
    install.hidden = true;
  };
  window.addEventListener('appinstalled', () => { install.hidden = true; });
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) && !matchMedia('(display-mode: standalone)').matches) {
    install.hidden = false;
    install.textContent = 'Install: Share → Add to Home Screen';
    install.onclick = () => { install.hidden = true; };
  }
  // Development uses live modules; only production installs the versioned offline shell.
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      status.hidden = false;
      status.textContent = 'Offline caching unavailable. Online play and local saves still work.';
    });
  }
}
