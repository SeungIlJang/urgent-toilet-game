// @capacitor-community/admob v7.2.0 안드로이드 구현을 흉내낸 가짜 플러그인.
// scripts/verify-ads.mjs(노드 검사)와 scripts/ads-harness.html(브라우저에서 실제 화면에 물려 보기)이 같이 쓴다.
// 따르는 동작 세 가지는 verify-ads.mjs 머리말에 적혀 있다. 플러그인을 올리면 소스와 다시 맞출 것.
export const EVENTS = {
  rewarded: 'reward', rewardDismissed: 'rewardDismissed', rewardFailedToShow: 'rewardFailedToShow',
  interDismissed: 'interDismissed', interFailedToShow: 'interFailedToShow',
};
export const IDS = { banner: 'b', inter: 'i', reward: 'r' };
export const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

export function fakeAdMob() {
  const listeners = new Map();
  const emit = name => { for (const fn of [...(listeners.get(name) || [])]) fn({}); };
  const f = {
    log: [], fill: true, loadDelay: 0, loadForever: false,
    bannerView: false, bannerVisible: false, rewardLoaded: false, interLoaded: false,
    rewardOnScreen: false, interOnScreen: false, rewardCall: null,
    listenerCount: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
    async initialize() { f.log.push('initialize'); },
    async addListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return { remove: async () => { listeners.get(name).delete(fn); } };
    },
    // 배너
    showBanner() {
      f.log.push('showBanner');
      if (f.bannerView) return new Promise(() => {});   // 이미 있으면 광고만 다시 받고 끝 — 보이게도, 풀리지도 않는다
      f.bannerView = true; f.bannerVisible = true; return Promise.resolve();
    },
    async hideBanner() { f.log.push('hideBanner'); if (!f.bannerView) throw new Error('never shown'); f.bannerVisible = false; },
    async resumeBanner() { f.log.push('resumeBanner'); if (f.bannerView) f.bannerVisible = true; },
    // 리워드
    async prepareRewardVideoAd() {
      f.log.push('prepareReward');
      if (f.loadForever) await new Promise(() => {});
      if (f.loadDelay) await tick(f.loadDelay);
      if (!f.fill) throw new Error('no fill');
      f.rewardLoaded = true;
    },
    showRewardVideoAd() {
      f.log.push('showReward');
      if (!f.rewardLoaded) return Promise.reject(new Error('not prepared'));
      f.rewardLoaded = false; f.rewardOnScreen = true;
      return new Promise(resolve => { f.rewardCall = resolve; });   // 보상을 받아야만 풀린다
    },
    userEarnsReward() { emit('reward'); f.rewardCall?.({}); },
    userClosesReward() { f.rewardOnScreen = false; emit('rewardDismissed'); },
    // 전면
    async prepareInterstitial() { f.log.push('prepareInter'); if (!f.fill) throw new Error('no fill'); f.interLoaded = true; },
    showInterstitial() {
      f.log.push('showInter');
      if (!f.interLoaded) return Promise.reject(new Error('not prepared'));
      f.interLoaded = false; f.interOnScreen = true;
      return Promise.resolve();                                      // 뜨자마자 풀린다
    },
    userClosesInterstitial() { f.interOnScreen = false; emit('interDismissed'); },
  };
  return f;
}
