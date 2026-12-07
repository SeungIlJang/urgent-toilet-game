/* AdMob 연결부 — 배너 · 전면 · 리워드.
 *
 * main.js 에서 떼어 낸 이유는 둘이다.
 *
 * 1) @capacitor-community/admob 의 약속(Promise)은 이름과 다르게 움직인다. 아래를 모르고 await 하면
 *    화면이 멈추거나 광고가 엉뚱한 때 뜬다. (node_modules/@capacitor-community/admob/android/... 의
 *    자바·코틀린 소스에서 확인)
 *      · showRewardVideoAd() 는 '보상을 받았을 때만' 풀린다. 광고를 중간에 닫으면 영원히 안 풀린다.
 *        닫힘은 Dismissed 이벤트로만 알 수 있다. 예전 코드는 이 약속을 기다려서, 부활 광고를 닫으면
 *        (부활 화면은 이미 지운 뒤라) 아무 UI 도 없는 화면에 갇혔다.
 *      · showInterstitial() 은 광고가 '뜨자마자' 풀린다. 닫힌 시점이 아니다.
 *      · hideBanner() 뒤의 showBanner() 는 배너를 다시 보이게 하지 않는다. resumeBanner() 여야 한다.
 *
 * 2) 플러그인을 인자로 받으므로 scripts/verify-ads.mjs 가 가짜 플러그인을 물려 흐름을 검사할 수 있다.
 *    웹 미리보기에서는 네이티브가 아니라 광고 코드가 아예 안 돌아서, 그것 말고는 확인할 길이 없다.
 *
 * ⚠️ 무효 트래픽으로 정지됐던 계정이다. 광고는 플레이어가 화면을 연타하고 있을 때 떠서는 안 된다 —
 *    전체 화면 광고는 반드시 '닫힌 뒤에' 다음 화면으로 넘어가야 한다.
 */

export const INTER_EVERY = 3;      // '다시 지키러 가기' 3번째마다 전면광고
export const INTER_MIN_RUN_S = 60; // 1분 안에 끝난 판 뒤에는 띄우지 않고 다음 차례로 미룬다
export const INTER_FREE_RUNS = 3;  // 설치 후 첫 3판은 전면광고를 세지도 않는다

const AD_TTL_MS = 50 * 60e3;       // 받아 둔 광고는 1시간이면 만료된다. 그 전에 새로 받는다.

/** 광고를 끈 빌드·웹 미리보기용. 리워드는 'unavailable' 이라 호출한 쪽이 시뮬레이션으로 대신한다. */
export const NO_ADS = {
  init: async () => false,
  showBanner: async () => {}, hideBanner: async () => {},
  preloadReward: async () => false, showRewarded: async () => 'unavailable',
  interstitialDue: () => false, showInterstitial: async () => false,
  touch() {},
};

/**
 * @param AdMob    플러그인 객체
 * @param events   플러그인 이벤트 이름 { rewarded, rewardDismissed, rewardFailedToShow, interDismissed, interFailedToShow }
 * @param ids      광고 단위 { banner, inter, reward } — 비어 있으면 그 형식은 안 띄운다
 * @param banner   배너를 처음 만들 때 넘길 옵션을 돌려주는 함수(크기·위치·여백)
 */
export function createAds({
  AdMob, events, ids, testing = true, banner = () => ({}), now = Date.now,
  att = false,        // iOS 에서만 true — 초기화 전에 추적 동의(ATT)를 묻는다
  graceMs = 300,      // 닫힘 신호가 보상 신호보다 먼저 올 때를 대비해 잠깐 기다리는 시간
  lostAfterMs = 3000, // 광고를 띄운 지 이만큼 지나 게임이 터치를 받으면 닫힘 신호를 놓친 것으로 본다
  loadWaitMs = 6000,  // 누른 뒤에 광고를 받아야 할 때 기다려 주는 최대 시간
}) {
  const st = {
    ready: false, initing: null,
    bannerShown: false, bannerCreated: false,
    reward: 'none', rewardAt: 0, rewardLoad: null,   // 'none' | 'loading' | 'ready'
    inter: 'none', interAt: 0,
    retries: 0,       // 마지막 전체 화면 광고 이후 '다시 지키러 가기' 횟수
    busy: false,      // 전체 화면 광고를 받거나 띄우는 중
    showing: null,    // 지금 떠 있는 전체 화면 광고 { since, lost }
  };

  function init() {
    return (st.initing ||= (async () => {
      // iOS: 초기화 전에 추적 동의(ATT)를 한 번 묻는다. 거절해도 광고는 나온다(맞춤 광고만 빠진다).
      // Info.plist 의 NSUserTrackingUsageDescription 이 있어야 창이 뜬다.
      if (att) {
        try {
          const { status } = await AdMob.trackingAuthorizationStatus();
          if (status === 'notDetermined') await AdMob.requestTrackingAuthorization();
        } catch { /* 플러그인이 못 물어봐도 광고 초기화는 계속한다 */ }
      }
      try { await AdMob.initialize({ initializeForTesting: testing }); st.ready = true; }
      catch { st.ready = false; }
      if (st.ready) preloadReward();
      return st.ready;
    })());
  }

  // ── 배너 ──────────────────────────────────────────────────────────────
  async function showBanner() {
    if (!st.ready || !ids.banner || st.bannerShown) return;
    st.bannerShown = true;
    try {
      if (st.bannerCreated) { await AdMob.resumeBanner(); return; }
      // 만들었다는 표시는 기다리기 전에 해 둔다. 만드는 도중에 숨김·다시 보임이 연달아 와도
      // 두 번째 showBanner 로 가지 않게 하기 위해서다(그 호출은 영원히 안 풀린다).
      st.bannerCreated = true;
      await AdMob.showBanner({ adId: ids.banner, ...banner() });
    } catch { st.bannerShown = false; }
  }
  async function hideBanner() {
    if (!st.bannerShown) return;
    st.bannerShown = false;
    try { await AdMob.hideBanner(); } catch {}
  }

  // ── 전체 화면 광고 공통 ────────────────────────────────────────────────
  /* 광고 하나를 띄우고, 그 광고가 화면에서 사라진 뒤에 풀리는 약속을 돌려준다.
     wire(end) 는 { 이벤트이름: 핸들러 } 를 돌려준다. end(값) 을 부르면 그 값으로 끝난다. */
  async function present(show, wire, lostValue) {
    let settle; const result = new Promise(r => { settle = r; });
    let done = false;
    const end = v => { if (done) return; done = true; st.showing = null; settle(v); };
    const handles = [];
    try {
      // 리스너를 다 붙인 뒤에 띄운다. 순서가 바뀌면 금방 닫힌 광고의 신호를 놓친다.
      for (const [name, fn] of Object.entries(wire(end))) handles.push(await AdMob.addListener(name, fn));
      st.showing = { since: now(), lost: () => end(lostValue()) };
      // 이 약속은 기다리지 않는다(리워드는 보상을 받아야만 풀린다). 준비된 광고가 없을 때의 거절만 받는다.
      Promise.resolve(show()).catch(() => end(null));
    } catch { end(null); }
    const v = await result;
    for (const h of handles) { try { await h?.remove?.(); } catch {} }
    return v;
  }

  /* 게임 화면이 터치를 받았다는 건 전체 화면 광고가 떠 있지 않다는 뜻이다 — 광고는 별도 액티비티라
     떠 있는 동안에는 게임이 터치를 받을 수 없다. 띄운 지 한참 지났는데 터치가 들어오면 닫힘 신호를
     놓친 것으로 보고 마무리한다. 이게 없으면 신호 하나를 놓쳤을 때 기다리던 화면이 영영 안 풀린다. */
  function touch() {
    const s = st.showing;
    if (s && now() - s.since > lostAfterMs) s.lost();
  }

  // ── 리워드 ────────────────────────────────────────────────────────────
  /* 미리 받아 둔다. 누른 뒤에 받기 시작하면 몇 초를 기다려야 하고, 그 사이에 다른 버튼을 누를 수 있다. */
  function preloadReward() {
    if (!st.ready || !ids.reward) return Promise.resolve(false);
    if (st.reward === 'ready') return Promise.resolve(true);
    if (st.reward === 'loading') return st.rewardLoad;
    st.reward = 'loading';
    return (st.rewardLoad = AdMob.prepareRewardVideoAd({ adId: ids.reward }).then(
      () => { st.reward = 'ready'; st.rewardAt = now(); return true; },
      () => { st.reward = 'none'; return false; },
    ));
  }

  /**
   * 리워드 광고를 띄운다. 광고가 닫힌 뒤에 풀린다.
   *  'rewarded'    끝까지 봤다
   *  'closed'      중간에 닫았다
   *  'unavailable' 띄울 광고가 없다(초기화 실패·광고 없음·시간 초과). 호출한 쪽이 대신 처리한다
   *  'busy'        다른 전체 화면 광고가 진행 중이다. 아무것도 하지 말 것
   */
  async function showRewarded() {
    if (st.initing) await st.initing;
    if (!st.ready || !ids.reward) return 'unavailable';
    if (st.busy) return 'busy';
    st.busy = true;
    try {
      if (st.reward === 'ready' && now() - st.rewardAt > AD_TTL_MS) st.reward = 'none';
      if (st.reward !== 'ready') {
        // 받는 데 너무 오래 걸리면 포기한다. 받던 광고는 버리지 않고 다음 번에 쓴다.
        let timer; const timeout = new Promise(r => { timer = setTimeout(() => r(false), loadWaitMs); });
        const ok = await Promise.race([preloadReward(), timeout]);
        clearTimeout(timer);
        if (!ok) return 'unavailable';
      }
      let got = false;
      const verdict = () => (got ? 'rewarded' : 'closed');
      const r = await present(
        () => AdMob.showRewardVideoAd(),
        end => ({
          [events.rewarded]: () => { got = true; },
          // 보통은 보상 신호가 먼저 오지만 순서가 뒤집히는 경우가 있어 잠깐 기다렸다가 판정한다.
          [events.rewardDismissed]: () => setTimeout(() => end(verdict()), graceMs),
          [events.rewardFailedToShow]: () => end(null),
        }),
        verdict,
      );
      st.reward = 'none';
      // 리워드를 본 사람에게는 전면광고를 처음부터 다시 센다. 스스로 광고를 본 직후에 또 띄우지 않는다.
      if (r === 'rewarded') st.retries = 0;
      return r ?? 'unavailable';
    } finally {
      st.busy = false;
      preloadReward();
    }
  }

  // ── 전면 ──────────────────────────────────────────────────────────────
  function preloadInterstitial() {
    if (!st.ready || !ids.inter || st.inter !== 'none') return;
    st.inter = 'loading';
    AdMob.prepareInterstitial({ adId: ids.inter }).then(
      () => { st.inter = 'ready'; st.interAt = now(); },
      () => { st.inter = 'none'; },
    );
  }

  /**
   * '다시 지키러 가기' 를 누를 때마다 한 번 부른다. true 면 지금 전면광고를 띄울 차례다.
   * 광고는 차례가 오기 한 판 전에 미리 받아 둔다 — 눌렀을 때 준비가 안 돼 있으면 기다리게 하지
   * 않고 이번에는 건너뛴다(차례는 유지된다).
   */
  function interstitialDue({ runSeconds, runsPlayed }) {
    if (!st.ready || !ids.inter || st.busy) return false;
    if (runsPlayed <= INTER_FREE_RUNS) return false;
    st.retries++;
    if (st.retries < INTER_EVERY) {
      if (st.retries === INTER_EVERY - 1) preloadInterstitial();
      return false;
    }
    if (st.inter === 'ready' && now() - st.interAt > AD_TTL_MS) st.inter = 'none';
    if (st.inter !== 'ready') { preloadInterstitial(); return false; }
    return runSeconds >= INTER_MIN_RUN_S;
  }

  /** 전면광고를 띄운다. 광고가 닫힌 뒤(또는 못 띄웠을 때)에 풀린다 — 새 판은 그 뒤에 시작할 것. */
  async function showInterstitial() {
    if (st.inter !== 'ready' || st.busy) return false;
    st.busy = true; st.inter = 'none'; st.retries = 0;
    try {
      const r = await present(
        () => AdMob.showInterstitial(),
        end => ({
          [events.interDismissed]: () => end(true),
          [events.interFailedToShow]: () => end(false),
        }),
        () => true,
      );
      return r === true;
    } finally { st.busy = false; }
  }

  return { init, showBanner, hideBanner, preloadReward, showRewarded, interstitialDue, showInterstitial, touch };
}
