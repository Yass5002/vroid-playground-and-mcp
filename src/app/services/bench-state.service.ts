import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { useBenchStore, type BenchState } from '../../core/store';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

@Injectable({ providedIn: 'root' })
export class BenchStateService {
  private readonly destroyRef = inject(DestroyRef);

  // Full store state signal (updated synchronously whenever Zustand emits)
  private readonly stateSig = signal<BenchState>(useBenchStore.getState());

  // Convenience fine-grained computed selectors
  readonly state = this.stateSig.asReadonly();
  readonly theme = computed(() => this.stateSig().theme);
  readonly inspect = computed(() => this.stateSig().inspect);
  readonly cameraPreset = computed(() => this.stateSig().cameraPreset);
  readonly cameraProjection = computed(() => this.stateSig().cameraProjection);
  readonly poseCardOpen = computed(() => this.stateSig().poseCardOpen);
  readonly activeModelId = computed(() => this.stateSig().activeModelId);
  readonly model = computed(() => this.stateSig().model);
  readonly models = computed(() => this.stateSig().models);
  readonly libraryStats = computed(() => this.stateSig().libraryStats);
  readonly libraryNotice = computed(() => this.stateSig().libraryNotice);
  readonly loadStatus = computed(() => this.stateSig().loadStatus);
  readonly animation = computed(() => this.stateSig().animation);
  readonly animationError = computed(() => this.stateSig().animationError);
  readonly look = computed(() => this.stateSig().look);
  readonly wardrobe = computed(() => this.stateSig().wardrobe);
  readonly wardrobePickMode = computed(() => this.stateSig().wardrobePickMode);
  readonly wardrobePickLevel = computed(() => this.stateSig().wardrobePickLevel);
  readonly wardrobeMultiSelect = computed(() => this.stateSig().wardrobeMultiSelect);
  readonly wardrobeSelectedIds = computed(() => this.stateSig().wardrobeSelectedIds);
  readonly wardrobeHoveredTarget = computed(() => this.stateSig().wardrobeHoveredTarget);
  readonly presets = computed(() => this.stateSig().presets);
  readonly lookNotice = computed(() => this.stateSig().lookNotice);
  readonly infoModelId = computed(() => this.stateSig().infoModelId);
  readonly modelHealth = computed(() => this.stateSig().modelHealth);
  readonly importCheckDismissedId = computed(() => this.stateSig().importCheckDismissedId);
  readonly repairPanelOpen = computed(() => this.stateSig().repairPanelOpen);
  readonly repairPreviewActive = computed(() => this.stateSig().repairPreviewActive);
  readonly retargetClipId = computed(() => this.stateSig().retargetClipId);
  readonly sculptModalOpen = computed(() => this.stateSig().sculptModalOpen);
  readonly poseSculpt = computed(() => this.stateSig().poseSculpt);
  readonly sceneObjects = computed(() => this.stateSig().sceneObjects);
  readonly activeTab = computed(() => this.stateSig().activeTab);
  readonly transformMode = computed(() => this.stateSig().transformMode);
  readonly avatarTransform = computed(() => this.stateSig().avatarTransform);
  readonly showFps = computed(() => this.stateSig().showFps);
  readonly dprPreset = computed(() => this.stateSig().dprPreset);
  readonly perf = computed(() => this.stateSig().perf);
  readonly sampleUrl = computed(() => this.stateSig().sampleUrl);
  readonly sampleCached = computed(() => this.stateSig().sampleCached);
  readonly sheetOpen = computed(() => this.stateSig().sheetOpen);
  readonly desktopPanelOpen = computed(() => this.stateSig().desktopPanelOpen);
  readonly desktopPanelWidth = computed(() => this.stateSig().desktopPanelWidth);
  readonly paletteOpen = computed(() => this.stateSig().paletteOpen);
  readonly shortcutsOpen = computed(() => this.stateSig().shortcutsOpen);
  readonly webglUnavailable = computed(() => this.stateSig().webglUnavailable);
  readonly bridgeStatus = computed(() => this.stateSig().bridgeStatus);
  readonly bridgeError = computed(() => this.stateSig().bridgeError);
  readonly bridgeMcpUrl = computed(() => this.stateSig().bridgeMcpUrl);
  readonly bridgeMode = computed(() => this.stateSig().bridgeMode);
  readonly localBridgeAvailable = computed(() => this.stateSig().localBridgeAvailable);
  readonly referenceMedia = computed(() => this.stateSig().referenceMedia);

  // Environment / Responsive / PWA signals
  readonly isOnline = signal<boolean>(typeof navigator === 'undefined' ? true : navigator.onLine);
  readonly isDesktop = signal<boolean>(
    typeof window === 'undefined' ? true : window.matchMedia('(min-width: 768px)').matches,
  );
  readonly isStandalone = signal<boolean>(false);
  readonly isIosSafari = signal<boolean>(false);
  private deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
  readonly canInstallPwa = signal<boolean>(false);

  // UI dialog triggers (Connect AI & Manual Pairing)
  readonly connectAiOpen = signal<boolean>(false);
  readonly pairModalOpen = signal<boolean>(false);

  constructor() {
    const unsubStore = useBenchStore.subscribe((next) => {
      this.stateSig.set(next);
    });

    const onOnline = () => this.isOnline.set(true);
    const onOffline = () => this.isOnline.set(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const mqDesktop = window.matchMedia('(min-width: 768px)');
    const onMqChange = (e: MediaQueryListEvent) => this.isDesktop.set(e.matches);
    mqDesktop.addEventListener('change', onMqChange);

    // PWA install detection
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    this.isStandalone.set(standalone);

    const ua = navigator.userAgent;
    const ios =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const safari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|Chrome/.test(ua);
    this.isIosSafari.set(ios && safari);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      this.deferredInstallPrompt = e as BeforeInstallPromptEvent;
      this.canInstallPwa.set(true);
    };
    const onAppInstalled = () => {
      this.deferredInstallPrompt = null;
      this.canInstallPwa.set(false);
      this.isStandalone.set(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    this.destroyRef.onDestroy(() => {
      unsubStore();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      mqDesktop.removeEventListener('change', onMqChange);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    });
  }

  get store(): BenchState {
    return useBenchStore.getState();
  }

  async promptPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
    if (!this.deferredInstallPrompt) return 'unavailable';
    await this.deferredInstallPrompt.prompt();
    const { outcome } = await this.deferredInstallPrompt.userChoice;
    this.deferredInstallPrompt = null;
    this.canInstallPwa.set(false);
    return outcome;
  }
}
