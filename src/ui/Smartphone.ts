import type { Transaction } from '../economy/Economy';
import type { ActiveJob, JobMessage, JobOffer, JobStats } from '../jobs/JobSystem';

export type PhoneTab = 'gps' | 'jobs' | 'messages' | 'contacts' | 'wallet' | 'vehicle' | 'home';

export interface PhoneVehicleState {
  id: string;
  label: string;
  fuel: number;
  condition: number;
  cleanliness: number;
  tuned: boolean;
}

export interface PhoneViewData {
  time: string;
  rupees: number;
  level: number;
  xp: number;
  achievements: string[];
  transactions: Transaction[];
  inventory: Record<string, number>;
  offers: JobOffer[];
  activeJob: ActiveJob | null;
  stats: JobStats;
  messages: JobMessage[];
  destination: { name: string; x: number; z: number } | null;
  routeLength: number;
  vehicle: PhoneVehicleState | null;
  atHome: boolean;
  nearService: 'fuel' | 'repair' | 'clean' | null;
  serviceCost: number;
}

export interface PhoneCallbacks {
  onAcceptJob: (id: string) => void;
  onCancelJob: () => void;
  onRefreshJobs: () => void;
  onOpenMap: () => void;
  onNavigateHome: () => void;
  onFastTravelHome: () => void;
  onRecoverVehicles: () => void;
  onSleep: () => void;
  onSaveAtHome: () => void;
  onUseItem: (id: string) => void;
  onRefuel: () => void;
  onRepair: () => void;
  onClean: () => void;
  onTune: () => void;
  onClose: () => void;
}

const TABS: Array<{ id: PhoneTab; label: string; icon: string }> = [
  { id: 'gps', label: 'GPS', icon: '⌖' },
  { id: 'jobs', label: 'Jobs', icon: '◈' },
  { id: 'messages', label: 'Messages', icon: '✉' },
  { id: 'contacts', label: 'Contacts', icon: '☎' },
  { id: 'wallet', label: 'Wallet', icon: '₹' },
  { id: 'vehicle', label: 'Vehicle', icon: '⛟' },
  { id: 'home', label: 'Home', icon: '⌂' },
];

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch] ?? ch));
}

/** Original in-game smartphone: all actions call back into real game systems. */
export class Smartphone {
  private readonly root: HTMLElement;
  private readonly screen: HTMLElement;
  private tab: PhoneTab = 'jobs';
  private data: PhoneViewData | null = null;

  constructor(mount: HTMLElement, private readonly cb: PhoneCallbacks) {
    this.root = document.createElement('div');
    this.root.id = 'phone-app';
    this.root.className = 'phone-app hidden';
    this.root.innerHTML = `
      <div class="phone-frame">
        <div class="phone-status">
          <span id="phone-carrier">RAJKOT · 4G</span>
          <span id="phone-clock">--:--</span>
        </div>
        <div class="phone-header">
          <div>
            <div class="phone-app-name">RAJKOT <span>સ્માર્ટફોન</span></div>
            <div class="phone-balance" id="phone-balance">₹0</div>
          </div>
          <button id="phone-close" class="phone-close" aria-label="Close phone">×</button>
        </div>
        <div class="phone-tabs" id="phone-tabs"></div>
        <div class="phone-screen" id="phone-screen"></div>
        <div class="phone-home-bar"><span>Jobs · Wallet · GPS · Home</span></div>
      </div>
    `;
    mount.appendChild(this.root);
    this.screen = this.root.querySelector('#phone-screen')!;
    this.root.querySelector('#phone-close')!.addEventListener('click', () => this.cb.onClose());
    const tabsEl = this.root.querySelector('#phone-tabs')!;
    for (const t of TABS) {
      const btn = document.createElement('button');
      btn.className = 'phone-tab';
      btn.dataset.tab = t.id;
      btn.innerHTML = `<span class="phone-tab-icon">${t.icon}</span><span>${t.label}</span>`;
      btn.addEventListener('click', () => {
        this.tab = t.id;
        this.renderTabs();
        this.renderBody();
      });
      tabsEl.appendChild(btn);
    }
  }

  public show(data: PhoneViewData, tab?: PhoneTab): void {
    this.data = data;
    if (tab) this.tab = tab;
    this.root.classList.remove('hidden');
    this.renderTabs();
    this.renderBody();
  }

  public hide(): void {
    this.root.classList.add('hidden');
  }

  public isVisible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  public refresh(data: PhoneViewData): void {
    this.data = data;
    if (this.isVisible()) this.renderBody();
  }

  private renderTabs(): void {
    this.root.querySelectorAll<HTMLElement>('.phone-tab').forEach((el) => {
      el.classList.toggle('active', el.dataset.tab === this.tab);
    });
  }

  private renderBody(): void {
    const d = this.data;
    if (!d) return;
    (this.root.querySelector('#phone-clock') as HTMLElement).textContent = d.time;
    (this.root.querySelector('#phone-balance') as HTMLElement).textContent = `₹${d.rupees.toLocaleString('en-IN')}`;
    switch (this.tab) {
      case 'gps': this.renderGps(d); break;
      case 'jobs': this.renderJobs(d); break;
      case 'messages': this.renderMessages(d); break;
      case 'contacts': this.renderContacts(); break;
      case 'wallet': this.renderWallet(d); break;
      case 'vehicle': this.renderVehicle(d); break;
      case 'home': this.renderHome(d); break;
    }
  }

  private button(label: string, cls: string, handler: () => void, disabled = false): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = `phone-btn ${cls}`;
    btn.textContent = label;
    btn.disabled = disabled;
    btn.addEventListener('click', handler);
    return btn;
  }

  private renderGps(d: PhoneViewData): void {
    this.screen.innerHTML = `<div class="phone-card">
      <div class="phone-card-title">GPS NAVIGATION <span>નકશો</span></div>
      <div class="phone-kv"><span>Destination</span><strong>${d.destination ? escapeHtml(d.destination.name) : 'None set'}</strong></div>
      <div class="phone-kv"><span>Distance</span><strong>${d.destination ? `${Math.round(d.routeLength)} m` : '—'}</strong></div>
      <div class="phone-map-placeholder">
        <div class="phone-map-grid"></div>
        <div class="phone-map-pin">${d.destination ? '◉' : '⌖'}</div>
        <div class="phone-map-caption">${d.destination ? 'Follow the amber route on the in-world minimap' : 'Open the city map to choose a destination'}</div>
      </div>
      <div class="phone-row" id="phone-gps-actions"></div>
    </div>`;
    const row = this.screen.querySelector('#phone-gps-actions')!;
    row.appendChild(this.button('Open City Map', 'primary', () => this.cb.onOpenMap()));
    row.appendChild(this.button('Home', '', () => this.cb.onNavigateHome()));
  }

  private renderJobs(d: PhoneViewData): void {
    const active = d.activeJob;
    let html = `<div class="phone-card">
      <div class="phone-card-title">WORK · RAJKOT <span>કામ</span></div>
      <div class="phone-kv"><span>Level</span><strong>${d.level} · ${d.xp} XP</strong></div>
      <div class="phone-kv"><span>Jobs done</span><strong>${d.stats.completed.food + d.stats.completed.taxi + d.stats.completed.courier}</strong></div>
    </div>`;
    if (active) {
      const o = active.offer;
      const target = active.stage === 'pickup' ? o.pickup : o.dropoff;
      html += `<div class="phone-card active-job">
        <div class="phone-card-title">ACTIVE · ${escapeHtml(o.title)}</div>
        <div class="phone-stage">${active.stage === 'pickup' ? '1 · COLLECT' : '2 · DELIVER'} → ${escapeHtml(target.name)}</div>
        <div class="phone-kv"><span>Distance</span><strong>${o.distanceMeters} m</strong></div>
        <div class="phone-kv"><span>Payment</span><strong>₹${o.reward}</strong></div>
        ${o.timeLimitSec ? `<div class="phone-kv"><span>Time limit</span><strong>${Math.max(0, Math.round(o.timeLimitSec - active.elapsed))} s</strong></div>` : ''}
        <div class="phone-row" id="phone-active-actions"></div>
      </div>`;
    } else {
      html += `<div class="phone-section-head">AVAILABLE JOBS <button id="phone-refresh-jobs" class="phone-link">Refresh</button></div>`;
      if (d.offers.length === 0) {
        html += `<div class="phone-empty">No jobs unlocked. Earn XP to reach Tier 2 (level 2) and Tier 3 (level 4).</div>`;
      }
      for (const offer of d.offers) {
        html += `<div class="phone-card job-card">
          <div class="phone-card-title">${escapeHtml(offer.title)} <span class="phone-pay">₹${offer.reward}</span></div>
          <div class="phone-job-route">${escapeHtml(offer.pickup.name)} → ${escapeHtml(offer.dropoff.name)}</div>
          <div class="phone-job-meta">${offer.distanceMeters} m · ${offer.vehicle === 'any' ? 'car or bike' : offer.vehicle === 'car-hatch' ? 'personal car' : 'motorcycle'}${offer.timeLimitSec ? ` · ${offer.timeLimitSec}s challenge` : ''}</div>
          <div class="phone-row"><button class="phone-btn primary" data-accept="${offer.id}">Accept Job</button></div>
        </div>`;
      }
    }
    this.screen.innerHTML = html;
    if (active) {
      this.screen.querySelector('#phone-active-actions')!.appendChild(
        this.button('Cancel Job', 'danger', () => this.cb.onCancelJob())
      );
    } else {
      this.screen.querySelector('#phone-refresh-jobs')?.addEventListener('click', () => this.cb.onRefreshJobs());
      this.screen.querySelectorAll<HTMLElement>('[data-accept]').forEach((btn) => {
        btn.addEventListener('click', () => this.cb.onAcceptJob(btn.dataset.accept!));
      });
    }
  }

  private renderMessages(d: PhoneViewData): void {
    this.screen.innerHTML = `<div class="phone-card">
      <div class="phone-card-title">MESSAGES <span>સંદેશા</span></div>
      ${d.messages.length === 0
        ? '<div class="phone-empty">No dispatch messages yet. Accept a job to hear from Rajkot dispatch.</div>'
        : d.messages.map((m) => `<div class="phone-msg">
            <div class="phone-msg-from">${escapeHtml(m.from)}</div>
            <div>${escapeHtml(m.body)}</div>
          </div>`).join('')}
    </div>`;
  }

  private renderContacts(): void {
    const contacts = [
      ['Rajkot Eats · Dispatch', 'Food orders & rider support'],
      ['Rajkot Taxi Union', 'Passenger fares & pickup requests'],
      ['Rajkot Courier Desk', 'Parcel collection & delivery'],
      ['Shanti Nivas · Home', 'Family · Gandhigram'],
    ];
    this.screen.innerHTML = `<div class="phone-card">
      <div class="phone-card-title">CONTACTS <span>સંપર્ક</span></div>
      ${contacts.map(([name, note]) => `<div class="phone-contact">
        <strong>${escapeHtml(name)}</strong><small>${escapeHtml(note)}</small>
      </div>`).join('')}
      <div class="phone-empty">Dispatch details are shown in Messages. Job offers arrive on this phone.</div>
    </div>`;
  }

  private renderWallet(d: PhoneViewData): void {
    const achievements = d.achievements.length
      ? d.achievements.map((a) => `<span class="phone-chip">${escapeHtml(a.replace(/^achievement:/, '').replace(/-/g, ' '))}</span>`).join('')
      : '<span class="phone-empty">No achievements yet</span>';
    const inventory = Object.keys(d.inventory).length
      ? Object.entries(d.inventory).map(([id, count]) => `<span class="phone-chip">${escapeHtml(id)} ×${count}</span>`).join('')
      : '<span class="phone-empty">Bag is empty</span>';
    this.screen.innerHTML = `<div class="phone-card">
      <div class="phone-card-title">WALLET & PROGRESS</div>
      <div class="phone-wallet-amount">₹${d.rupees.toLocaleString('en-IN')}</div>
      <div class="phone-kv"><span>Level / XP</span><strong>${d.level} · ${d.xp}</strong></div>
      <div class="phone-subhead">ACHIEVEMENTS</div><div class="phone-chips">${achievements}</div>
      <div class="phone-subhead">BAG</div><div class="phone-chips" id="phone-bag">${inventory}</div>
      <div class="phone-subhead">TRANSACTIONS</div>
      <div id="phone-tx">${d.transactions.length === 0 ? '<div class="phone-empty">No transactions yet</div>' :
        d.transactions.map((t) => `<div class="phone-tx-row">
          <span class="${t.amount >= 0 ? 'credit' : 'debit'}">${t.amount >= 0 ? '+' : '−'}₹${Math.abs(t.amount).toLocaleString('en-IN')}</span>
          <span>${escapeHtml(t.label)}</span>
        </div>`).join('')}</div>
    </div>`;
    this.screen.querySelectorAll<HTMLElement>('#phone-bag .phone-chip').forEach((chip, i) => {
      const id = Object.keys(d.inventory)[i];
      if (!id) return;
      chip.style.cursor = 'pointer';
      chip.title = 'Use / consume';
      chip.addEventListener('click', () => this.cb.onUseItem(id));
    });
  }

  private renderVehicle(d: PhoneViewData): void {
    const v = d.vehicle;
    this.screen.innerHTML = `<div class="phone-card">
      <div class="phone-card-title">MY VEHICLE <span>મારું વાહન</span></div>
      ${v ? `
        <div class="phone-kv"><span>Vehicle</span><strong>${escapeHtml(v.label)}</strong></div>
        <div class="phone-meter"><span>Fuel</span><div><i style="width:${v.fuel}%"></i></div><b>${Math.round(v.fuel)}%</b></div>
        <div class="phone-meter"><span>Condition</span><div><i style="width:${v.condition}%"></i></div><b>${Math.round(v.condition)}%</b></div>
        <div class="phone-meter"><span>Clean</span><div><i style="width:${v.cleanliness}%"></i></div><b>${Math.round(v.cleanliness)}%</b></div>
        <div class="phone-kv"><span>Engine tune</span><strong>${v.tuned ? 'Installed' : 'Not installed'}</strong></div>
      ` : '<div class="phone-empty">No personal vehicle is active. Walk to your car or bike and press F.</div>'}
      <div class="phone-subhead">SERVICES · NEARBY: ${d.nearService ?? 'none'}</div>
      <div class="phone-row">
        ${this.buttonHtml('Refuel · ₹' + d.serviceCost, d.nearService === 'fuel')}
        ${this.buttonHtml('Repair · ₹' + d.serviceCost, d.nearService === 'repair')}
        ${this.buttonHtml('Wash · ₹' + d.serviceCost, d.nearService === 'clean')}
      </div>
      <div class="phone-row">
        ${this.buttonHtml('Engine Tune · ₹250', true)}
        ${this.buttonHtml('Recover Vehicles', true)}
      </div>
    </div>`;
    const buttons = this.screen.querySelectorAll<HTMLButtonElement>('.phone-btn');
    const actions = [() => this.cb.onRefuel(), () => this.cb.onRepair(), () => this.cb.onClean(), () => this.cb.onTune(), () => this.cb.onRecoverVehicles()];
    buttons.forEach((btn, i) => {
      btn.disabled = btn.disabled || !v;
      const action = actions[i];
      if (action) btn.addEventListener('click', action);
    });
  }

  private buttonHtml(label: string, enabled: boolean): string {
    return `<button class="phone-btn ${enabled ? 'primary' : ''}" ${enabled ? '' : 'disabled'}>${label}</button>`;
  }

  private renderHome(d: PhoneViewData): void {
    this.screen.innerHTML = `<div class="phone-card">
      <div class="phone-card-title">SHANTI NIVAS <span>ઘર</span></div>
      <div class="phone-kv"><span>Location</span><strong>Gandhigram · Home</strong></div>
      <div class="phone-kv"><span>Status</span><strong>${d.atHome ? 'You are at home' : 'Away from home'}</strong></div>
      <div class="phone-kv"><span>Local time</span><strong>${escapeHtml(d.time)}</strong></div>
      <div class="phone-row" id="phone-home-actions"></div>
      <div class="phone-empty">Sleeping restores health and stamina and advances the clock. Saving at home keeps your wallet, jobs and inventory.</div>
    </div>`;
    const row = this.screen.querySelector('#phone-home-actions')!;
    row.appendChild(this.button('GPS Home', '', () => this.cb.onNavigateHome()));
    row.appendChild(this.button('Fast Travel', '', () => this.cb.onFastTravelHome()));
    row.appendChild(this.button('Sleep', 'primary', () => this.cb.onSleep(), !d.atHome));
    row.appendChild(this.button('Save', 'primary', () => this.cb.onSaveAtHome(), !d.atHome));
  }
}
