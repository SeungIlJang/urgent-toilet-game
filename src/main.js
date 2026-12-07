import Phaser from 'phaser';
import { t, k, setLang, getLang, detectLang, LANGS, LANG_NAMES } from './i18n.js';
import { SoundKit } from './sound-kit.js';
import { createScreenMethods } from './ui-screens.js';
import { createHudMethods, HUD_BOTTOM, slotRects, CARD_W, CARD_H, UP_W, UP_H, UP_DY } from './hud-ui.js';
import { Capacitor } from '@capacitor/core';
import { AdMob, RewardAdPluginEvents, InterstitialAdPluginEvents, BannerAdPosition, BannerAdSize } from '@capacitor-community/admob';
import { createAds, NO_ADS } from './ads.js';
import './style.css';
import { waveSpawnCount, waveSpawnGap, enemyHpMul, enemySpeedMul, bossKind, eliteChance, clearHealPct, ELITE_KINDS, ELITE_HP_MUL, ELITE_SPEED_MUL, ELITE_DMG_MUL, SPAWN_TOP, RUSH_FROM, RUSH_MUL,
  DOUBLE_FROM, DOUBLE_PCT, TRIPLE_FROM, TRIPLE_PCT } from './balance.js';

// AdMob. 실광고는 `VITE_REAL_ADS=1` 로 빌드했을 때만 켜진다(= npm run build:release).
// 손으로 플래그를 뒤집던 방식은 개발 중 실광고를 눌러 계정이 정지될 위험이 있어 빌드 환경으로 옮겼다.
// `import.meta.env.VITE_REAL_ADS` 는 vite 가 빌드 때 리터럴로 치환한다.
// optional chaining(`import.meta.env?.`)을 쓰면 치환이 안 되고 빈 객체가 남아 항상 테스트 광고가 되니 주의.
const USE_TEST_ADS = import.meta.env.VITE_REAL_ADS !== '1';
// 빌드 산출물이 어느 모드로 굳었는지 확인용. scripts/sync-www.mjs 가 이 문자열을 검사한다.
const AD_MODE = USE_TEST_ADS ? 'ad-mode:test' : 'ad-mode:real';
if (typeof window !== 'undefined') window.__AD_MODE__ = AD_MODE;
// 광고 스위치. 2026-11-03 ~ 12-02 AdMob 계정 정지 기간에는 false 로 끊어 뒀다가 12-04 에 되살렸다.
// false 로 두면 아래 ADS 가 NO_ADS 가 되어 배너·전면·리워드가 전부 AdMob 을 타지 않고,
// 리워드는 showAdFallback 이 받아 보상이 그대로 지급된다(=광고 없이 보상만 나간다).
// 상수라 번들러가 createAds(src/ads.js)를 통째로 지운다 — 껐는지 켰는지는 빌드 산출물에
// 'initializeForTesting' 이 있는지로 확인할 수 있다(켜짐 1회 · 꺼짐 0회).
// 끄고 켜는 건 OTA 로만 반영된다. 앱이 games/toilet.html 을 우선 로드하므로 AAB 만 올려선 안 바뀐다.
// ⚠️ 무효 트래픽으로 정지됐던 계정이다. 추가 위반이면 영구 정지라 직접 광고를 누르지 말 것.
const ADS_ENABLED = true;
const ADMOB_REWARD_ID = 'ca-app-pub-9017259597860535/5418809176';
const ADMOB_TEST_REWARD_ID = 'ca-app-pub-3940256099942544/5224354917';
// 전면광고(게임오버 다시도전 3회당 1번).
const ADMOB_INTER_ID = 'ca-app-pub-9017259597860535/6246963624';
const ADMOB_TEST_INTER_ID = 'ca-app-pub-3940256099942544/1033173712';
// 하단 배너. 결과(게임오버) 화면에서만 띄운다. 플레이 중에는 띄우지 않는다 — 한 판(약 3분)에
// 1~5회 노출이 전부라 리워드 한 번의 1/7쯤밖에 못 벌면서, 연타하는 손가락 옆에 광고를 두게 된다.
const ADMOB_BANNER_ID = 'ca-app-pub-9017259597860535/3698103162';
const ADMOB_TEST_BANNER_ID = 'ca-app-pub-3940256099942544/6300978111';
// iOS 는 AdMob 에서 앱·광고단위가 따로다(2026-12-06 생성, 앱 ID 는 ios/App/App/Info.plist 의
// GADApplicationIdentifier). OTA 로 같은 번들이 두 플랫폼에 나가므로 빌드가 아니라 실행 때 고른다.
// 테스트 ID 도 플랫폼별로 다르다 — test 쪽은 구글이 공개한 iOS 샘플 유닛.
const ADMOB_IOS_IDS = { banner: 'ca-app-pub-9017259597860535/9150439461', inter: 'ca-app-pub-9017259597860535/3755797502', reward: 'ca-app-pub-9017259597860535/5211194454' };
const ADMOB_IOS_TEST_IDS = { banner: 'ca-app-pub-3940256099942544/2934735716', inter: 'ca-app-pub-3940256099942544/4411468910', reward: 'ca-app-pub-3940256099942544/1712485313' };
const IS_IOS = Capacitor.getPlatform() === 'ios';
// 제스처 바(홈 인디케이터) 높이. index.html 의 viewport-fit=cover 가 있어야 값이 잡힌다.
// 이걸 배너의 margin 으로 넘기지 않으면 배너가 제스처 바와 겹친다.
const bottomInset = () => { try { const p = document.createElement('div'); p.style.cssText = 'position:fixed;left:0;bottom:0;width:0;height:env(safe-area-inset-bottom,0px);visibility:hidden;pointer-events:none'; document.body.appendChild(p); const h = Math.round(p.getBoundingClientRect().height); p.remove(); return h; } catch { return 0; } };
// 광고 연결부. 흐름과 그 이유는 src/ads.js 머리말에, 검사는 scripts/verify-ads.mjs 에 있다.
// __ADS_FOR_TEST__: scripts/ads-harness.html 이 가짜 플러그인을 물린 연결부를 미리 걸어 두는 자리다.
// 광고 코드는 네이티브에서만 도는데, 이게 있어야 개발 서버에서 실제 화면(버튼·부활·결과)에 물려 볼 수 있다.
const ADS = globalThis.__ADS_FOR_TEST__ || ((ADS_ENABLED && Capacitor.isNativePlatform()) ? createAds({
  AdMob, testing: USE_TEST_ADS, att: IS_IOS,
  ids: IS_IOS
    ? (USE_TEST_ADS ? ADMOB_IOS_TEST_IDS : ADMOB_IOS_IDS)
    : USE_TEST_ADS
      ? { banner: ADMOB_TEST_BANNER_ID, inter: ADMOB_TEST_INTER_ID, reward: ADMOB_TEST_REWARD_ID }
      : { banner: ADMOB_BANNER_ID, inter: ADMOB_INTER_ID, reward: ADMOB_REWARD_ID },
  events: {
    rewarded: RewardAdPluginEvents.Rewarded, rewardDismissed: RewardAdPluginEvents.Dismissed, rewardFailedToShow: RewardAdPluginEvents.FailedToShow,
    interDismissed: InterstitialAdPluginEvents.Dismissed, interFailedToShow: InterstitialAdPluginEvents.FailedToShow,
  },
  banner: () => ({ adSize: BannerAdSize.ADAPTIVE_BANNER, position: BannerAdPosition.BOTTOM_CENTER, margin: bottomInset() }),
}) : NO_ADS);
// 광고 보상 수치. 화면 문구가 이 값을 끼워 넣으므로 여기만 바꾸면 된다.
const AD_GEM_REWARD = 20, AD_GEM_DAILY = 3; // 상점 '광고 보고 💎' — 하루 3번. W10 한 판이 35💎, 첫 강화가 11💎이다
const AD_COIN_BOOST = 1.5;                  // 결과 화면 '광고 보고 코인 1.5배로 시작' — 그 판 동안만
/** 출석 보상(💎). 연속 출석 7일까지 오른다. 광고로 한 번 더 받는 양도 같다. */
const attendReward = streak => 15 + Math.min(streak || 1, 7) * 5;
import { RunDiagnostics } from './run-diagnostics.js';

// Never register a service worker. In an APK, purge leftovers from older builds.
if (Capacitor.isNativePlatform()) {
  navigator.serviceWorker?.getRegistrations?.().then(items => items.forEach(item => item.unregister()));
  globalThis.caches?.keys?.().then(keys => Promise.all(keys.map(key => caches.delete(key))));
}

// 캐릭터 스프라이트. 파일명이 그대로 텍스처 키가 된다(e_germ.png → 'e_germ').
// vite 가 base64 로 인라인하므로 단일 HTML 안에 들어가고, OTA·APK 양쪽에서 추가 설정이 필요 없다.
// 폴더가 비어 있으면 ART 가 {} 가 되고, 예전처럼 코드로 그린 텍스처가 그대로 쓰인다.
const ART = import.meta.glob('./assets/*.png', { eager: true, query: '?url', import: 'default' });
const ART_SCALE = 0.5; // 스프라이트를 게임 기준의 2배 해상도로 받았으므로 절반 크기로 그린다
const W = 540, H = 960, BASE_LINE = 812, SAVE_KEY = 'urgentDefenseV1';
// 플레이 영역은 540x960 고정이다. 요즘 폰은 훨씬 길어서 FIT 으로 맞추면 위아래에 검은 띠가 남는다
// (실측: 412x915 기기에서 위 91px·아래 92px). 그 공간을 캔버스 안으로 끌어와 위쪽은 HUD 전용 띠로,
// 아래쪽은 제스처바 자리로 쓴다. 덕분에 HUD 가 적이 내려오는 길을 더 이상 가리지 않는다.
// 16:9 기기에서는 남는 공간이 없어 BAND=0 이 되고 예전처럼 HUD 가 플레이 영역에 겹쳐 그려진다.
const SCREEN_RATIO = (globalThis.innerHeight || H) / (globalThis.innerWidth || W);
const CANVAS_H = Math.round(Math.min(Math.max(W * SCREEN_RATIO, H), 1280));
// 남는 세로 공간의 55% 를 위(HUD)에, 나머지는 아래(제스처바)에 준다.
const BAND = Math.round(Math.min((CANVAS_H - H) * 0.55, 240));
// 액션 칸 아랫줄과 화면 바닥 사이에 비워 둘 높이(캔버스 px).
// 칸은 화면 맨 아래까지 내려오는데, 안드로이드 15+ 에서는 웹뷰가 내비게이션 바 밑까지 깔린다.
//  · 웹뷰가 바 높이를 알려 주면(env(safe-area-inset-bottom) > 0) style.css 의 body padding 이 이미
//    캔버스를 바 위로 올려 놓았다 → 여백만 둔다.
//  · 웹뷰가 화면 전체를 쓰는데 높이를 못 알려 주면(구형 WebView) 바가 캔버스를 덮고 있다.
//    제스처 바(24dp)인지 3버튼(48dp)인지 알 길이 없으므로 큰 쪽에 맞춘다 — 강화 버튼이 내비게이션
//    버튼 밑에 깔리는 것보다 바닥이 조금 남는 편이 낫다.
//  · 그 밖(브라우저, 엣지투엣지가 아닌 구형 안드로이드)은 화면 끝이 곧 캔버스 끝이다.
const slotSafeBottom = () => {
  const MARGIN = 10, NAV_BAR_DP = 48;
  try {
    const vw = globalThis.innerWidth || W, vh = globalThis.innerHeight || H, sh = globalThis.screen?.height || 0;
    const barOverCanvas = bottomInset() === 0 && sh > 0 && sh - vh < 20;
    const cssPerPx = Math.min(vw / W, vh / CANVAS_H);   // FIT 배율: 캔버스 1px 이 화면에서 몇 px 인가
    return MARGIN + (barOverCanvas ? Math.round(NAV_BAR_DP / cssPerPx) : 0);
  } catch { return MARGIN; }
};
// 액션 칸 4개의 자리(캔버스 좌표). HUD 가 그리는 것과 탭 판정이 같은 값을 보게 한 벌만 만든다.
// 플레이 중에 하단 배너를 다시 띄우려면 배너 높이를 slotSafeBottom 에 더해야 한다 — 배너는 웹뷰를
// 줄여 주지 않고 위에 덧얹혀서, 칸이 가려지면 누를 때 광고가 눌린다(2026-12-07 에 배너째 뺐다).
const SLOT_RECTS = slotRects(W, CANVAS_H, slotSafeBottom());
// 안전 영역 값은 웹뷰가 막 떴을 때는 0 으로 잡힐 수 있다(그러면 위 판단이 '바가 캔버스를 덮는다' 로
// 기울어 칸이 필요 이상 올라간다). 장면을 만들 때마다(= 판마다) 다시 재서 같은 배열에 덮어쓴다 —
// hud-ui.js 의 그림과 여기 탭 판정이 이 배열 하나를 같이 본다.
const refreshSlotRects = () => { slotRects(W, CANVAS_H, slotSafeBottom()).forEach((r, i) => { SLOT_RECTS[i] = r; }); };
// 버전은 package.json 하나만 고치면 되도록 vite define(__APP_VERSION__)으로 주입한다.
const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
const load = () => { try { return JSON.parse(localStorage.getItem(SAVE_KEY) || '{}'); } catch { return {}; } };
const save = value => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(value)); } catch {} };
const todayKey = () => new Date().toLocaleDateString('sv-SE');

// Hero skins: mint/sunset/night unlock via missions; the rest are bought with coins.
const LOOKS = {
  classic: { name: k('기본 수비대'), tint: 0xffffff, perk: '', desc: k('균형 잡힌 기본형') },
  mint: { name: k('민트 사수'), tint: 0xb9ffe2, perk: 'rate', desc: k('연사 속도 +') },
  sunset: { name: k('노을 포병'), tint: 0xffc0a8, perk: 'power', desc: k('공격력 +') },
  night: { name: k('밤하늘 요새'), tint: 0xbcc8ff, perk: 'hp', desc: k('기지 내구도 +') },
  speedster: { name: k('기관총 사수'), tint: 0xfff07a, perk: 'rate2', desc: k('연사 대폭 +'), gem: 120 },
  camel: { name: k('폭격기'), tint: 0xf2c48d, perk: 'bomb', desc: k('폭탄 위력·범위 +'), gem: 220 },
  golden: { name: k('황금 수비대'), tint: 0xffd24a, perk: 'gold', desc: k('코인 획득 2배'), gem: 400 },
};
const MISSIONS = [
  { id: 'kills', label: k('적 60 처치'), target: 60, reward: 'mint', value: s => s.kills },
  { id: 'wave', label: k('웨이브 10 도달'), target: 10, reward: 'sunset', value: s => s.wave },
  { id: 'bomb', label: k('폭탄 25회 사용'), target: 25, reward: 'night', value: s => s.bombsUsed },
];
const UPGRADES = [
  { id: 'power', name: k('공격력'), desc: k('자동 발사 데미지 +'), base: 45, max: 6 },
  { id: 'rate', name: k('연사 속도'), desc: k('더 빠르게 발사'), base: 55, max: 6 },
  { id: 'bomb', name: k('폭탄 강화'), desc: k('폭탄 위력·범위 +'), base: 60, max: 6 },
  { id: 'basehp', name: k('기지 내구도'), desc: k('화장실 HP +'), base: 70, max: 6 },
  { id: 'coin', name: k('코인 부스트'), desc: k('코인 획득량 +'), base: 70, max: 5 },
];
// 영구 강화는 💎보석으로 산다. 보석은 판이 끝나도 남으므로 코인보다 훨씬 천천히 들어오고, 가격 곡선도 완만하다.
const upgCost = (u, lvl) => Math.round(u.base * 0.25 * (lvl + 1) * (1 + lvl * 0.25));
// In-run promotion (전직): pick one at Lv5, its advancement at Lv10.
const JOBS1 = [
  { id: 'warrior', name: k('전사'), desc: k('변기가 투구를 쓴다! 공격력 대폭↑ · 기지 최대체력↑') },
  { id: 'mage', name: k('법사'), desc: k('변기가 마법사 모자를! 모든 탄이 착탄 시 폭발(범위)') },
  { id: 'archer', name: k('궁수'), desc: k('변기가 두건을 두른다! 연사 대폭↑ · 관통(적 2명)') },
];
const JOBS2 = {
  warrior: { id: 'berserker', name: k('광전사'), desc: k('공격력 폭증 · 처치할 때마다 기지 회복') },
  mage: { id: 'archmage', name: k('대마법사'), desc: k('폭발 범위·위력 폭증') },
  archer: { id: 'sniper', name: k('명사수'), desc: k('모든 적 관통 + 초고속 연사') },
};
// Level-up upgrade cards: pick 1 of 3 on each non-job level. Stacking, run-scoped.
// 희귀도에 따라 뽑힐 확률과 테두리 색이 달라진다. 전설은 판을 뒤집는 카드만 넣는다.
const RARITY = {
  common: { name:k('일반'), color:0x59c2ff, hex:'#59c2ff', weight:60 },
  rare:   { name:k('희귀'), color:0xb06bff, hex:'#b06bff', weight:30 },
  epic:   { name:k('전설'), color:0xffd24a, hex:'#ffd24a', weight:10 },
};
const UPCARDS = [
  { id:'dmg',    r:'common', icon:'🔥', name:k('화력 강화'), desc:k('공격력 +30%'),        apply:s=>{s.runDmg*=1.30} },
  { id:'fire',   r:'common', icon:'⚡', name:k('속사'),      desc:k('연사 속도 +20%'),     apply:s=>{s.runFire*=0.83} },
  { id:'heal',   r:'common', icon:'❤️', name:k('기지 수리'), desc:k('기지 HP 50% 회복'),   apply:s=>{s.baseHp=Math.min(s.baseMax,s.baseHp+Math.round(s.baseMax*0.5))} },
  { id:'coin',   r:'common', icon:'🪙', name:k('황금 손'),   desc:k('코인 획득 +40%'),     apply:s=>{s.runCoinMul*=1.4} },
  { id:'guard',  r:'common', icon:'🛡️', name:k('방벽 보강'), desc:k('기지 최대 HP +25%'),  apply:s=>{const add=Math.round(s.baseMax*0.25);s.baseMax+=add;s.baseHp+=add} },
  { id:'multi',  r:'rare',   icon:'➕', name:k('멀티샷'),    desc:k('탄환 +1발'),          apply:s=>{s.runBolts+=1} },
  { id:'pierce', r:'rare',   icon:'🎯', name:k('관통탄'),    desc:k('적 관통 +1'),         apply:s=>{s.runPierce+=1} },
  { id:'big',    r:'rare',   icon:'🔵', name:k('대구경탄'),  desc:k('탄 크기↑ · 공격력 +12%'), apply:s=>{s.runBoltSize+=3;s.runDmg*=1.12} },
  { id:'rapid',  r:'rare',   icon:'🌀', name:k('연사 개조'), desc:k('연사 속도 +35%'),     apply:s=>{s.runFire*=0.74} },
  { id:'explode',r:'epic',   icon:'💥', name:k('폭발탄'),    desc:k('모든 탄이 착탄 시 폭발!'), once:true, apply:s=>{s.runExplode=true} },
  { id:'over',   r:'epic',   icon:'☄️', name:k('과부하'),    desc:k('공격력 +60%'),        apply:s=>{s.runDmg*=1.60} },
  { id:'volley', r:'epic',   icon:'🎆', name:k('일제 사격'), desc:k('탄환 +2발'),          apply:s=>{s.runBolts+=2} },
];
// 액션 칸에 들어가는 특수 아이템. 한 판에 이 중 3종이 뽑혀 물폭탄과 함께 네 칸을 채운다.
// 회복은 여기 없다 — 성격이 달라 기지 수리(🔧)로 분리했다. SPECIALS 는 전부 공격·템포 도구다.
//   회복은 다쳤을 때만 값이 있어 만피면 한 칸이 죽어 있었고, 수치로도 쉬운 구간(도착률 1.3/s)만
//   더 쉽게 만들고 어려운 구간(7.8/s)에서는 있으나 마나였다. 난이도 곡선을 거꾸로 건드렸다.
const SPECIALS = [
  { id:'rain',   name:k('총알비'),   icon:'🌧️', cd:6000,  color:0x59c2ff },
  { id:'bolt',   name:k('번개'),     icon:'⚡',  cd:8000,  color:0xffe14d },
  { id:'freeze', name:k('얼리기'),   icon:'❄️', cd:9000,  color:0x7fdfff },
  { id:'flush',  name:k('물내리기'), icon:'🌀', cd:10000, color:0x6fb6ff },
  { id:'spin',   name:k('솔질'),     icon:'🧹', cd:7000,  color:0xffa35e },
];
/* 칸이 열리는 웨이브. 물폭탄은 처음부터, 특수 아이템 셋은 하나씩 늘어난다.
   넷을 한꺼번에 주면 도착률 1.3/s 인 1웨이브가 너무 헐거워지고, 해제의 재미도 없다. */
const SLOT_OPEN_AT = [1, 2, 4, 7];
// Purchasable weapons change the firing pattern/feel. basic is free/default.
// gem = 영구 해금 가격(💎), up = 판 안에서만 유지되는 강화의 기준 가격(🪙).
// 아이템 강화. 무기(weaponLevels)와 같이 '판 단위'다 — 🪙로 사고, 다음 판에는 Lv.0 부터 시작한다.
// 영구로 남기려면 💎로 사야 하는데, 그건 타이틀의 영구 강화가 맡는 자리다.
// 단가 90 일 때는 하나 만렙에 2,430 🪙 이었는데, W10 까지 쉬지 않고 벌어도 누적 수입이
// 2,049 였다. 투자처는 아이템 4 + 무기 1 로 다섯인데 한 군데도 못 채우니, 네 칸 중 세 칸은
// 늘 회색으로 남았다. 45 로 내려 하나 만렙을 1,215 로 만든다 — W8 쯤이면 한 칸은 채운다.
// Lv.5 까지는 완만해서 W8 쯤 한 칸을 채운다. 거기서 끝내면 W15 이후 🪙가 죽은 자원이 됐다
// (봇 측정: W15 612 → W21 14,613 인데 살 게 없었다). Lv.6~8 을 가파르게 열어 후반 목표로 둔다.
const ITEM_MAX = 8;
const itemUpCost = lvl => Math.round(45 * (lvl + 1) * (1 + lvl * 0.3) * (lvl >= 5 ? Math.pow(1.9, lvl - 4) : 1));
// 판에서 사는 기지 수리. 살수록 비싸져서 무한 회복이 되지 않는다.
const repairBuyCost = bought => Math.round(400 * Math.pow(1.8, bought));
const WEAPONS = [
  { id: 'basic', name: k('기본 볼트'), desc: k('균형 잡힌 단발'), gem: 0, up: 130, bolts: 1, spread: 0, pierce: 1, dmg: 1, fire: 1, color: 0xfff6cf, size: 8, upDesc: k('데미지+ · 연사+') },
  { id: 'shotgun', name: k('산탄총'), desc: k('3발 부채꼴 발사'), gem: 90, up: 235, bolts: 3, spread: 0.22, pierce: 1, dmg: 0.75, fire: 1.2, color: 0xffb347, size: 7, upDesc: k('데미지+ · 3Lv마다 탄+1') },
  { id: 'rapid', name: k('기관총'), desc: k('작은 탄 초고속 연사'), gem: 160, up: 323, bolts: 1, spread: 0, pierce: 1, dmg: 0.7, fire: 0.5, color: 0xff6b6b, size: 6, upDesc: k('데미지+ · 연사 대폭+') },
  { id: 'laser', name: k('관통 레이저'), desc: k('적 4명 관통 + 강력'), gem: 250, up: 428, bolts: 1, spread: 0, pierce: 4, dmg: 1.6, fire: 1.25, color: 0x59c2ff, size: 11, upDesc: k('데미지+ · 2Lv마다 관통+1') },
  { id: 'grenade', name: k('유탄 발사기'), desc: k('착탄 시 소폭발(범위)'), gem: 330, up: 515, bolts: 1, spread: 0, pierce: 1, dmg: 1.15, fire: 1.5, color: 0x9c5cff, size: 12, explode: true, upDesc: k('데미지+ · 폭발 범위+') },
];
const WEP_MAX = 8; // per-weapon upgrade cap; each level = +12% that weapon's damage
const wepUpCost = (wp, lvl) => Math.round(wp.up * (lvl + 1) * (1 + lvl * 0.3));
/** 한 판을 마쳤을 때 받는 💎. 깊이 들어갈수록 영구 성장이 빨라진다. */
const gemPayout = (wave, score) => 5 + wave * 3 + Math.floor(score / 1200);
// Backgrounds shift by wave tier for a sense of escalation.
const THEMES = [
  { sky: 0xa9e8f3, ground: 0x577a45, edge: 0x31572c },
  { sky: 0xffd3a5, ground: 0x8a5a3c, edge: 0x5c3a26 },
  { sky: 0xb39ddb, ground: 0x4a3c6b, edge: 0x2f2647 },
  { sky: 0x2c3e70, ground: 0x22304f, edge: 0x121a30 },
  { sky: 0x0b1026, ground: 0x0e1430, edge: 0x060a1c },
];
// 전부 noSpin: 새 스프라이트는 모든 적에 얼굴이 있어서, 회전시키면 얼굴이 뒤집혀 보인다.
// (코드로 그리던 시절엔 둥근 적만 돌려서 티가 덜 났다.)
const ENEMIES = {
  germ:  { tex:'e_germ',  tint:0x7ad64a, scale:.469, r:25, hp:3,  speed:58,  dmg:7,  reward:2, noSpin:true },
  spore: { tex:'e_spore', tint:0x4dd2c0, scale:.344, r:19, hp:5,  speed:92,  dmg:8,  reward:3, weave:2.6, weavePer:150, noSpin:true },
  fly:   { tex:'e_fly',   tint:0xff4d4d, scale:.406, r:22, hp:4,  speed:120, dmg:6,  reward:3, weave:1.4, weavePer:220, noSpin:true },
  paper: { tex:'e_paper', tint:0xdfe6ee, scale:.563, r:30, hp:15, speed:40,  dmg:16, reward:5, noSpin:true },
  fart:  { tex:'e_fart',  tint:0x9fce6a, scale:.5,   r:27, hp:6,  speed:46,  dmg:9,  reward:3, weave:3.0, weavePer:260, noSpin:true },
  slime: { tex:'e_slime', tint:0xb06bff, scale:.453, r:25, hp:9,  speed:48,  dmg:12, reward:5, split:true, noSpin:true },
  roach: { tex:'e_roach', tint:0x8a5a2c, scale:.641, r:35, hp:20, speed:30,  dmg:22, reward:8, noSpin:true },
  truck: { tex:'e_truck', tint:0x9c7a34, scale:.72,  r:40, hp:30, speed:22,  dmg:26, reward:12, noSpin:true },
  roll:    { tex:'e_roll',        tint:0xf0f2f6, scale:.453, r:25, hp:8,  speed:60,  dmg:9,  reward:3, noSpin:true },
  plunger: { tex:'e_plunger',     tint:0xc0392b, scale:.469, r:26, hp:10, speed:112, dmg:14, reward:4, noSpin:true },
  sink:    { tex:'e_sink',        tint:0xdfe6ee, scale:.688, r:38, hp:28, speed:26,  dmg:24, reward:11, noSpin:true },
  soap:    { tex:'e_soap',        tint:0x53c9b6, scale:.359, r:20, hp:5,  speed:100, dmg:8,  reward:3, weave:3.0, weavePer:200, noSpin:true },
  mosquito:{ tex:'e_mosquito',    tint:0xff4d4d, scale:.344, r:19, hp:4,  speed:138, dmg:7,  reward:3, weave:1.8, weavePer:170, noSpin:true },
  tissuer: { tex:'e_tissue_red',  tint:0xff5c6e, scale:.406, r:22, hp:6,  speed:116, dmg:9,  reward:3, noSpin:true },
  tissueb: { tex:'e_tissue_blue', tint:0x5c8cff, scale:.438, r:24, hp:16, speed:42,  dmg:12, reward:5, noSpin:true },
};

class GameScene extends Phaser.Scene {
  constructor(){super('urgent-defense')}
  // src/assets 의 PNG 를 전부 등록한다. 여기서 키가 만들어지면
  // makeEnemyTextures()/makePoopTexture() 의 'textures.exists' 가드가 코드 드로잉을 알아서 건너뛴다.
  preload(){for(const [path,url] of Object.entries(ART))this.load.image(path.split('/').pop().replace('.png',''),url)}
  // Phaser 는 텍스트를 그릴 캔버스 높이를 폰트 메트릭만 보고 잡는다. 한글 + 굵은 글꼴(bold/900) 조합에서는
  // 실제 글리프가 그 메트릭 위로 삐져나와 윗부분이 싹둑 잘린다('몰려오는 적을…', '화면을 탭해…', '레벨 업!' 등).
  // 텍스트가 110곳이라 하나씩 고치는 대신, 생성 시점에 글꼴 크기 비례 여백을 자동으로 끼워 넣는다.
  // 위·아래에 같은 양을 넣어야 origin(.5) 텍스트의 화면상 위치가 그대로 유지된다.
  patchTextPadding(){
    if(this._textPatched)return;this._textPatched=true;
    const make=this.add.text.bind(this.add);
    this.add.text=(x,y,txt,style={})=>{
      const size=parseInt(style.fontSize,10)||16,extra=Math.ceil(size*0.35),p=style.padding,
        base=k=>typeof p==='number'?p:(p?.[k]??p?.[(k==='top'||k==='bottom')?'y':'x']??0);
      return make(x,y,txt,{...style,padding:{left:base('left'),right:base('right'),top:base('top')+extra,bottom:base('bottom')+extra}})};}
  create(data={}) {
    this.patchTextPadding();
    this.settings=load();this.settings.unlocked||=['classic'];this.settings.selected||='classic';this.settings.upgrades||={};
    /* 언어: 사용자가 직접 고른 적이 있으면(langPinned) 그 값을 끝까지 쓰고, 고른 적이 없으면
       기기 언어를 '매번' 다시 본다. 예전에는 첫 실행 때 정해진 값이 그대로 저장돼서, 나중에
       폰 언어를 바꾸면 런처 이름만 바뀌고 게임 안은 그대로라 서로 어긋났다. */
    this.settings.lang=this.settings.langPinned?(this.settings.lang||detectLang()):detectLang();
    setLang(this.settings.lang);
    // 지갑 두 개: 💎보석은 영구(영구 강화·스킨·무기 해금), 🪙코인은 그 판에서만 쓰고 사라진다(무기 강화).
    // 예전엔 코인 하나로 둘 다 사서, 죽을 때마다 전부 0이 되고 출석 보상도 의미가 없었다.
    this.settings.gems=+this.settings.gems||0;
    if(this.settings.coins)
      { this.settings.gems+=Math.round(this.settings.coins*0.3);this.settings.coins=0 } // v1.0 저장분 이관
    this.upg={};for(const u of UPGRADES)this.upg[u.id]=Math.min(u.max,+this.settings.upgrades[u.id]||0); // 영구 강화 (보석으로 구매)
    if(this.settings.missionDay!==todayKey()){this.settings.missionDay=todayKey();this.settings.dailyProgress={kills:0,wave:0,bomb:0};this.settings.completed={};save(this.settings)}
    this.settings.dailyProgress||={kills:0,wave:0,bomb:0};this.settings.weaponsOwned||=['basic'];this.settings.weapon||='basic';this.reducedMotion=matchMedia?.('(prefers-reduced-motion: reduce)').matches||false;
    // Derived stats from permanent upgrades + hero perk + selected weapon.
    const perk=LOOKS[this.settings.selected]?.perk;
    this.settings.weaponLevels={}; // 무기 강화는 판 단위. 씬이 새로 뜰 때마다(=새 판) 0부터 시작한다.
    this.boltDmg=4+this.upg.power*3+(perk==='power'?4:0);
    this.perkRate=perk==='rate';this.perkRate2=perk==='rate2';
    this.jobFireMul=1;this.jobDmgMul=1;this.jobPierceMin=0;this.jobExplode=false;this.jobExplodeBig=false;this.jobHeal=false;
    // Arsenal: ONE selected weapon is equipped (settings.weapon). After death you re-pick one of your owned weapons.
    {const _o=this.settings.weaponsOwned;let _id=this.settings.weapon;if(!_o.includes(_id))_id=_o[0]||'basic';this.settings.weapon=_id;const wp=WEAPONS.find(w=>w.id===_id)||WEAPONS[0],lv=this.settings.weaponLevels[_id]||0;this.arsenal=[{wp,lv,dmgMul:wp.dmg*(1+lv*0.10),bolts:wp.bolts+(_id==='shotgun'?Math.floor(lv/3):0),pierce:wp.pierce+(_id==='laser'?Math.floor(lv/2):0),miniR:72+(_id==='grenade'?lv*10:0),fireFactor:wp.fire*((_id==='basic'||_id==='rapid')?(1-lv*0.04):1),lvlFireMul:1,lastFire:0}];}
    this.bombDmgBase=7+this.upg.bomb*3+(perk==='bomb'?4:0);this.bombRBase=118+this.upg.bomb*16+(perk==='bomb'?30:0);
    this.bombDmg=this.bombDmgBase;this.bombR=this.bombRBase;this.bombCd=2500;
    this.coinMult=1+this.upg.coin*0.25+(perk==='gold'?1:0);
    this.baseMax=100+this.upg.basehp*30+(perk==='hp'?40:0);
    Object.assign(this,{state:'ready',score:0,coins:0,kills:0,bombsUsed:0,wave:0,baseHp:this.baseMax,toSpawn:0,spawnGap:900,lastSpawn:0,lastFire:0,bombReadyAt:0,slots:null,repairs:1,repairsBought:0,freezeUntil:0,streak:0,streakAt:0,_lastWarn:0,level:1,xp:0,xpNext:10,job:'',job2:'',_settled:false,_settleResult:null,revived:false,runDmg:1,runFire:1,runBolts:0,runPierce:0,runExplode:false,runBoltSize:0,runCoinMul:1,upsTaken:[],upCounts:{},rerolls:1});
    this.enemies=[];this.bolts=[];
    this.bestScore=+this.settings.bestScore||0;this.bestWave=+this.settings.bestWave||0;this.sound=new SoundKit(this.settings);this.events.once('shutdown',()=>this.sound.destroy());
    // 장면이 다시 시작되면 화면 위 물체는 다 사라지지만 this 에 남은 참조는 그대로다 — 직접 비운다.
    this.adBlocker=null;this.attendOverlay=null;
    // 곧바로 새 판이 시작될 참이면 첫 화면은 보이지 않는다. 출석 팝업 같은 건 띄우지 말아야 한다.
    this._autoStarting=!!data.autoStart;
    this.createWorld();this.createHero();refreshSlotRects();this.createHud();this.createInput();this.showStart();this.initAdMob();
    this._autoStarting=false;
    this.diagnostics=new RunDiagnostics();window.__URGENT_DIAGNOSTICS__=this.diagnostics.report;
    this.onRuntimeError=e=>this.diagnostics.error(e?.error||e?.reason||e);
    window.addEventListener('error',this.onRuntimeError);window.addEventListener('unhandledrejection',this.onRuntimeError);
    this.events.once('shutdown',()=>{window.removeEventListener('error',this.onRuntimeError);window.removeEventListener('unhandledrejection',this.onRuntimeError)});
    if(data.autoStart)this.beginPlay();
  }
  makeTexFx(){
    if(!this.textures.exists('vgrad')){const cw=8,ch=256,t=this.textures.createCanvas('vgrad',cw,ch),ctx=t.getContext(),g=ctx.createLinearGradient(0,0,0,ch);g.addColorStop(0,'rgba(8,18,38,0.42)');g.addColorStop(.45,'rgba(8,18,38,0.0)');g.addColorStop(1,'rgba(0,0,0,0.30)');ctx.fillStyle=g;ctx.fillRect(0,0,cw,ch);t.refresh()}
    // 타이틀 배경. 본편 세상이 밝은 하늘색인데 타이틀만 남색이라 분위기가 정반대였다.
    if(!this.textures.exists('titlebg')){const cw=8,ch=256,t=this.textures.createCanvas('titlebg',cw,ch),ctx=t.getContext(),g=ctx.createLinearGradient(0,0,0,ch);
      g.addColorStop(0,'#a9e4ff');g.addColorStop(.40,'#d6f2ff');g.addColorStop(.70,'#f3efff');g.addColorStop(1,'#ffe4ef');ctx.fillStyle=g;ctx.fillRect(0,0,cw,ch);t.refresh()}
    // 타이틀 제목 뒤 조명용 라디얼 글로우. 가산 합성으로 깔아야 어두운 배경에서 탁해지지 않는다.
    if(!this.textures.exists('glow')){const s=256,t=this.textures.createCanvas('glow',s,s),ctx=t.getContext(),g=ctx.createRadialGradient(s/2,s/2,0,s/2,s/2,s/2);g.addColorStop(0,'rgba(255,255,255,0.90)');g.addColorStop(.5,'rgba(255,255,255,0.26)');g.addColorStop(1,'rgba(255,255,255,0)');ctx.fillStyle=g;ctx.fillRect(0,0,s,s);t.refresh()}
    if(!this.textures.exists('btile')){const s=64,t=this.textures.createCanvas('btile',s,s),ctx=t.getContext();ctx.fillStyle='rgba(255,255,255,0.92)';ctx.fillRect(3,3,s-6,s-6);ctx.strokeStyle='rgba(90,120,150,0.95)';ctx.lineWidth=4;ctx.strokeRect(0,0,s,s);t.refresh()}
  }
  makeEnemyTextures(){
    if(this.textures.exists('e_germ'))return;
    const S=128,C=64,PI=Math.PI,mk=(key,draw,sz)=>{const g=this.add.graphics();draw(g);g.generateTexture(key,sz||S,sz||S);g.destroy()};
    const eyes=(g,cx,cy,sp,er,pc)=>{g.fillStyle(0xffffff,1);g.fillCircle(cx-sp,cy,er);g.fillCircle(cx+sp,cy,er);g.fillStyle(pc||0x201409,1);g.fillCircle(cx-sp,cy+er*.2,er*.5);g.fillCircle(cx+sp,cy+er*.2,er*.5);g.fillStyle(0xffffff,.9);g.fillCircle(cx-sp-er*.3,cy-er*.3,er*.18);g.fillCircle(cx+sp-er*.3,cy-er*.3,er*.18)};
    // germ — spiky green ball (angry)
    mk('e_germ',g=>{g.fillStyle(0x54ad2c,1);for(let i=0;i<11;i++){const a=i/11*PI*2;g.fillTriangle(C+Math.cos(a)*58,C+Math.sin(a)*58,C+Math.cos(a-.16)*38,C+Math.sin(a-.16)*38,C+Math.cos(a+.16)*38,C+Math.sin(a+.16)*38)}g.fillStyle(0x7ad64a,1);g.fillCircle(C,C,40);g.fillStyle(0x63c238,1);g.fillCircle(C,C-4,34);eyes(g,C,60,15,11);g.lineStyle(4,0x1a2a10,1);g.beginPath();g.arc(C,86,10,1.15*PI,1.85*PI,true);g.strokePath()});
    // fly — dark body + wings + red eyes
    mk('e_fly',g=>{g.fillStyle(0xbfe0ff,.5);g.fillEllipse(C-26,C-6,44,26);g.fillEllipse(C+26,C-6,44,26);g.fillStyle(0x33343f,1);g.fillEllipse(C,C+6,58,64);g.fillStyle(0x222330,1);g.fillEllipse(C,C+22,44,34);g.fillStyle(0xff4d4d,1);g.fillCircle(C-15,C-8,14);g.fillCircle(C+15,C-8,14);g.fillStyle(0xffffff,.85);g.fillCircle(C-19,C-12,4);g.fillCircle(C+11,C-12,4)});
    // paper — crumpled white wad
    mk('e_paper',g=>{g.fillStyle(0xe9edf2,1);g.fillCircle(C-16,C+6,30);g.fillCircle(C+18,C-2,30);g.fillCircle(C,C+18,28);g.fillCircle(C+2,C-14,26);g.fillStyle(0xffffff,1);g.fillCircle(C,C,30);g.lineStyle(3,0xc3ccd6,.9);g.lineBetween(C-24,C-6,C-2,C+8);g.lineBetween(C+6,C-16,C+20,C+2);g.lineBetween(C-6,C+18,C+14,C+20);eyes(g,C,C-2,14,9)});
    // fart — green gas cloud
    mk('e_fart',g=>{g.fillStyle(0x9fce6a,.95);g.fillCircle(C-22,C+4,24);g.fillCircle(C+22,C+4,24);g.fillCircle(C-6,C-16,24);g.fillCircle(C+14,C-14,22);g.fillCircle(C,C+14,26);g.fillStyle(0xb6e087,.95);g.fillCircle(C,C,24);g.fillStyle(0x2a3a18,1);g.fillEllipse(C-14,C,8,4);g.fillEllipse(C+14,C,8,4);g.lineStyle(3,0x2a3a18,1);g.beginPath();g.arc(C,C+10,8,.15*PI,.85*PI,false);g.strokePath()});
    // slime — purple droplet
    mk('e_slime',g=>{g.fillStyle(0x9b4dff,1);g.fillTriangle(C,C-40,C-26,C-2,C+26,C-2);g.fillCircle(C,C+8,36);g.fillStyle(0xb06bff,1);g.fillCircle(C,C+8,30);g.fillStyle(0xffffff,.35);g.fillEllipse(C-12,C-2,14,20);eyes(g,C,C+8,15,12);g.fillStyle(0x2a1440,1);g.fillEllipse(C,C+30,16,8)});
    // roach — brown beetle with legs
    mk('e_roach',g=>{g.lineStyle(5,0x3a2412,1);for(const s of[-1,1]){g.lineBetween(C+s*22,C-6,C+s*46,C-20);g.lineBetween(C+s*24,C+4,C+s*50,C+2);g.lineBetween(C+s*22,C+16,C+s*46,C+26)}g.fillStyle(0x6e451f,1);g.fillEllipse(C,C+4,74,84);g.fillStyle(0x8a5a2c,1);g.fillEllipse(C,C-6,66,60);g.fillStyle(0x5b3818,1);g.fillCircle(C,C-30,20);g.lineStyle(4,0x3a2412,1);g.lineBetween(C-8,C-46,C-16,C-58);g.lineBetween(C+8,C-46,C+16,C-58);eyes(g,C,C-30,9,7)});
    // spore — teal spiky diamond (fast)
    mk('e_spore',g=>{g.fillStyle(0x2fae9c,1);for(let i=0;i<7;i++){const a=i/7*PI*2;g.fillTriangle(C+Math.cos(a)*50,C+Math.sin(a)*50,C+Math.cos(a-.2)*26,C+Math.sin(a-.2)*26,C+Math.cos(a+.2)*26,C+Math.sin(a+.2)*26)}g.fillStyle(0x4dd2c0,1);g.fillCircle(C,C,28);eyes(g,C,C,11,9)});
    // 정화조 차 — cute septic tank truck (slow, tanky)
    mk('e_truck',g=>{g.fillStyle(0x1c1c22,1);g.fillCircle(C-42,104,15);g.fillCircle(C+42,104,15);g.fillStyle(0x555562,1);g.fillCircle(C-42,104,6);g.fillCircle(C+42,104,6);g.fillStyle(0x9c7a34,1);g.fillRoundedRect(C-54,40,108,60,18);g.fillStyle(0xb8933f,1);g.fillRoundedRect(C-54,40,108,22,12);g.fillStyle(0xffd24a,1);g.fillRect(C-54,74,108,8);g.fillStyle(0x3a2a12,1);for(let i=0;i<6;i++)g.fillRect(C-50+i*20,74,8,8);g.fillStyle(0x4f95cf,1);g.fillRoundedRect(C+16,8,42,42,10);g.fillStyle(0xcdeeff,1);g.fillRoundedRect(C+22,14,30,16,6);g.fillStyle(0x555562,1);g.fillRect(C-58,28,7,18);eyes(g,C-8,60,15,11);g.lineStyle(4,0x2a1c0c,1);g.beginPath();g.arc(C-8,80,10,.15*PI,.85*PI,false);g.strokePath();g.fillStyle(0x6b4226,1);g.fillCircle(C+30,63,9);g.fillStyle(0x8a5a34,1);g.fillCircle(C+30,60,6)});
    // 두루마리 휴지
    mk('e_roll',g=>{g.fillStyle(0xf0f2f6,1);g.fillRoundedRect(C-42,C-30,84,72,16);g.fillStyle(0xffffff,1);g.fillEllipse(C,C-30,84,26);g.fillStyle(0xd7dbe3,1);g.fillEllipse(C,C-30,42,12);g.fillStyle(0x9aa2b1,1);g.fillEllipse(C,C-30,16,6);g.fillStyle(0xffffff,1);g.fillRect(C-16,C+40,32,26);g.lineStyle(2,0xd0d5de,1);g.lineBetween(C-16,C+52,C+16,C+52);eyes(g,C,C+8,15,10);g.lineStyle(4,0x2a2f3a,1);g.beginPath();g.arc(C,C+26,9,.18*PI,.82*PI,false);g.strokePath()});
    // 뚜러뻥
    mk('e_plunger',g=>{g.fillStyle(0x6e451f,1);g.fillRect(C-5,C-52,10,48);g.fillStyle(0xa8712f,1);g.fillCircle(C,C-52,7);g.fillStyle(0xc0392b,1);g.fillEllipse(C,C+26,74,30);g.fillStyle(0xd0442f,1);g.fillRoundedRect(C-34,C-6,68,34,12);g.fillStyle(0x9c2b1e,1);g.fillEllipse(C,C+28,60,16);eyes(g,C,C+8,14,10)});
    // 세면대
    mk('e_sink',g=>{g.fillStyle(0xbfc6d0,1);g.fillRect(C-4,C-46,8,26);g.fillRect(C-4,C-46,22,7);g.fillStyle(0xffffff,1);g.fillRect(C-16,C+30,32,30);g.fillStyle(0xffffff,1);g.fillRoundedRect(C-52,C-8,104,46,16);g.fillStyle(0xeef2f7,1);g.fillEllipse(C,C-8,100,30);g.fillStyle(0xcfe6f2,1);g.fillEllipse(C,C-6,74,20);eyes(g,C,C+2,15,10);g.fillStyle(0xff9db0,.55);g.fillCircle(C-40,C+14,10);g.fillCircle(C+40,C+14,10)});
    // 비누
    mk('e_soap',g=>{g.fillStyle(0x53c9b6,1);g.fillRoundedRect(C-36,C-24,72,48,20);g.fillStyle(0x7fe0d0,1);g.fillRoundedRect(C-36,C-24,72,18,14);g.fillStyle(0xffffff,.85);g.fillCircle(C-46,C-18,6);g.fillCircle(C+40,C+20,5);g.fillCircle(C+48,C+2,4);eyes(g,C,C,13,9);g.lineStyle(3,0x123f39,1);g.beginPath();g.arc(C,C+12,8,.2*PI,.8*PI,false);g.strokePath()});
    // 모기
    mk('e_mosquito',g=>{g.fillStyle(0xbfe0ff,.45);g.fillEllipse(C-20,C-8,40,22);g.fillEllipse(C+20,C-8,40,22);g.fillStyle(0x3a3f4a,1);g.fillEllipse(C,C+4,26,52);g.fillStyle(0x2a2e37,1);g.fillEllipse(C,C+24,16,26);g.lineStyle(3,0x2a2e37,1);g.lineBetween(C,C+40,C,C+58);for(const s of[-1,1]){g.lineBetween(C+s*8,C+6,C+s*24,C+18);g.lineBetween(C+s*8,C+14,C+s*24,C+30)}g.fillStyle(0xff4d4d,1);g.fillCircle(C-9,C-16,10);g.fillCircle(C+9,C-16,10);g.fillStyle(0xffffff,.85);g.fillCircle(C-12,C-19,3);g.fillCircle(C+6,C-19,3)});
    // 빨간 휴지
    mk('e_tissue_red',g=>{g.fillStyle(0xff5c6e,1);g.fillRoundedRect(C-34,C-28,68,58,10);g.fillStyle(0xff8090,1);g.fillTriangle(C-34,C-28,C,C-46,C+34,C-28);g.lineStyle(3,0xd83a4d,1);g.lineBetween(C-20,C-10,C-20,C+22);g.lineBetween(C+2,C-14,C+2,C+22);g.lineBetween(C+22,C-10,C+22,C+22);eyes(g,C,C+2,14,10);g.lineStyle(4,0x7a1420,1);g.beginPath();g.arc(C,C+20,8,.15*PI,.85*PI,false);g.strokePath()});
    // 파란 휴지
    mk('e_tissue_blue',g=>{g.fillStyle(0x5c8cff,1);g.fillRoundedRect(C-34,C-28,68,58,10);g.fillStyle(0x8ab0ff,1);g.fillTriangle(C-34,C-28,C,C-46,C+34,C-28);g.lineStyle(3,0x3a5fd8,1);g.lineBetween(C-20,C-10,C-20,C+22);g.lineBetween(C+2,C-14,C+2,C+22);g.lineBetween(C+22,C-10,C+22,C+22);eyes(g,C,C+2,14,10);g.lineStyle(4,0x14265a,1);g.beginPath();g.arc(C,C+20,8,.15*PI,.85*PI,false);g.strokePath()});
    // bosses
    const BC=110,B=220;
    mk('e_boss',g=>{g.fillStyle(0xb01f7a,1);for(let i=0;i<14;i++){const a=i/14*PI*2;g.fillTriangle(BC+Math.cos(a)*100,BC+Math.sin(a)*100,BC+Math.cos(a-.13)*70,BC+Math.sin(a-.13)*70,BC+Math.cos(a+.13)*70,BC+Math.sin(a+.13)*70)}g.fillStyle(0xe23bb0,1);g.fillCircle(BC,BC,74);g.fillStyle(0xc72e97,1);g.fillCircle(BC,BC-6,64);g.fillStyle(0xffd24a,1);g.fillTriangle(BC-46,BC-58,BC-30,BC-92,BC-14,BC-58);g.fillTriangle(BC-16,BC-58,BC,BC-100,BC+16,BC-58);g.fillTriangle(BC+14,BC-58,BC+30,BC-92,BC+46,BC-58);g.fillRect(BC-48,BC-62,96,14);eyes(g,BC,BC-4,28,20,0x3a0a28);g.lineStyle(6,0x3a0a28,1);g.beginPath();g.arc(BC,BC+40,20,1.12*PI,1.88*PI,true);g.strokePath();g.fillStyle(0xffffff,1);g.fillTriangle(BC-12,BC+30,BC-4,BC+30,BC-8,BC+44);g.fillTriangle(BC+12,BC+30,BC+4,BC+30,BC+8,BC+44)},B);
    mk('e_bossbig',g=>{g.fillStyle(0x4a138f,1);for(let i=0;i<16;i++){const a=i/16*PI*2;g.fillTriangle(BC+Math.cos(a)*104,BC+Math.sin(a)*104,BC+Math.cos(a-.12)*72,BC+Math.sin(a-.12)*72,BC+Math.cos(a+.12)*72,BC+Math.sin(a+.12)*72)}g.fillStyle(0x7a1fff,1);g.fillCircle(BC,BC,78);g.fillStyle(0x611acc,1);g.fillCircle(BC,BC-6,66);g.fillStyle(0xffd24a,1);g.fillTriangle(BC-52,BC-60,BC-34,BC-100,BC-16,BC-60);g.fillTriangle(BC-18,BC-60,BC,BC-108,BC+18,BC-60);g.fillTriangle(BC+16,BC-60,BC+34,BC-100,BC+52,BC-60);g.fillRect(BC-54,BC-64,108,15);g.fillStyle(0xffffff,1);g.fillCircle(BC-30,BC,24);g.fillCircle(BC+30,BC,24);g.fillStyle(0xff3b3b,1);g.fillCircle(BC-28,BC+4,12);g.fillCircle(BC+32,BC+4,12);g.lineStyle(7,0x1a0530,1);g.lineBetween(BC-50,BC-24,BC-14,BC-12);g.lineBetween(BC+50,BC-24,BC+14,BC-12);g.beginPath();g.arc(BC,BC+46,24,1.1*PI,1.9*PI,true);g.strokePath();g.fillStyle(0xffffff,1);g.fillTriangle(BC-14,BC+34,BC-4,BC+34,BC-9,BC+50);g.fillTriangle(BC+14,BC+34,BC+4,BC+34,BC+9,BC+50)},B);
    // 웅장한 정화조 (최상위 보스, 10웨이브마다)
    mk('e_boss_septic',g=>{
      g.fillStyle(0x1c1c22,1);g.fillCircle(BC-72,192,26);g.fillCircle(BC+72,192,26);g.fillStyle(0x555562,1);g.fillCircle(BC-72,192,11);g.fillCircle(BC+72,192,11);
      g.fillStyle(0x7a5a26,1);g.fillRoundedRect(BC-98,72,196,122,28);
      g.fillStyle(0x9c7a34,1);g.fillRoundedRect(BC-98,72,196,42,22);
      g.fillStyle(0xffd24a,1);g.fillRect(BC-98,120,196,14);g.fillRect(BC-98,154,196,8);
      g.fillStyle(0x3a2a12,1);for(let i=0;i<10;i++)g.fillRect(BC-94+i*20,120,10,14);
      g.fillStyle(0xbfa04a,1);for(let i=0;i<6;i++)g.fillCircle(BC-80+i*32,84,4);
      g.fillStyle(0xffd24a,1);g.fillTriangle(BC-48,68,BC-31,24,BC-14,68);g.fillTriangle(BC-17,68,BC,14,BC+17,68);g.fillTriangle(BC+14,68,BC+31,24,BC+48,68);g.fillRect(BC-50,62,100,14);
      g.fillStyle(0xff5c7a,1);g.fillCircle(BC,30,6);
      g.fillStyle(0xffffff,1);g.fillCircle(BC-36,126,25);g.fillCircle(BC+36,126,25);
      g.fillStyle(0xff3b3b,1);g.fillCircle(BC-33,131,13);g.fillCircle(BC+39,131,13);
      g.lineStyle(9,0x2a1c0c,1);g.lineBetween(BC-60,104,BC-18,118);g.lineBetween(BC+60,104,BC+18,118);
      g.beginPath();g.arc(BC,168,28,1.1*PI,1.9*PI,true);g.strokePath();
      g.fillStyle(0xffffff,1);g.fillTriangle(BC-17,158,BC-6,158,BC-11,178);g.fillTriangle(BC+17,158,BC+6,158,BC+11,178);
      g.fillStyle(0x6b4226,1);g.fillEllipse(BC,182,42,20);g.fillStyle(0x8a5a34,1);g.fillCircle(BC,174,10);
    },B);
  }
  makeBaseTexture(){if(this.textures.exists('toiletbase'))return;const g=this.add.graphics(),cx=170,PI=Math.PI;
    // floor plate + pedestal
    g.fillStyle(0xd7dee6,1);g.fillRoundedRect(cx-104,300,208,30,14);
    g.fillStyle(0xffffff,1);g.fillRoundedRect(cx-66,244,132,74,16);
    g.fillStyle(0xe6ebf1,1);g.fillRoundedRect(cx-66,244,132,20,10);
    // bowl
    g.fillStyle(0xffffff,1);g.fillEllipse(cx,206,200,156);
    g.fillStyle(0xe3e8ef,1);g.fillEllipse(cx,162,190,64);
    g.fillStyle(0xffffff,1);g.fillEllipse(cx,162,154,46);
    g.fillStyle(0xbfe6f5,1);g.fillEllipse(cx,166,120,34);
    g.lineStyle(6,0xffd24a,1);g.strokeEllipse(cx,162,190,64); // 금테 (웅장)
    // 물방울 반짝
    g.fillStyle(0xffffff,.85);g.fillCircle(cx-22,160,5);
    // tank
    g.fillStyle(0xffffff,1);g.fillRoundedRect(cx-82,66,164,116,18);
    g.fillStyle(0xeef2f7,1);g.fillRoundedRect(cx-88,56,176,22,11);
    g.lineStyle(4,0xffd24a,1);g.strokeRoundedRect(cx-82,66,164,116,18);
    g.fillStyle(0xffd24a,1);g.fillCircle(cx,72,7); // 물내림 버튼(금)
    // 왕관 (웅장)
    g.fillStyle(0xffd24a,1);g.fillTriangle(cx-42,52,cx-27,16,cx-12,52);g.fillTriangle(cx-15,52,cx,8,cx+15,52);g.fillTriangle(cx+12,52,cx+27,16,cx+42,52);g.fillRect(cx-44,46,88,12);
    g.fillStyle(0xff5c7a,1);g.fillCircle(cx,22,5);g.fillStyle(0x5ce1ff,1);g.fillCircle(cx-27,26,4);g.fillCircle(cx+27,26,4);
    // 귀여운 얼굴 (탱크)
    g.fillStyle(0xffffff,1);g.fillCircle(cx-30,120,20);g.fillCircle(cx+30,120,20);
    g.fillStyle(0x2a2f3a,1);g.fillCircle(cx-27,124,10);g.fillCircle(cx+33,124,10);
    g.fillStyle(0xffffff,1);g.fillCircle(cx-33,116,4);g.fillCircle(cx+27,116,4);
    g.fillStyle(0xff9db0,.6);g.fillCircle(cx-48,140,11);g.fillCircle(cx+48,140,11);
    g.lineStyle(4,0x2a2f3a,1);g.beginPath();g.arc(cx,140,14,.18*PI,.82*PI,false);g.strokePath();
    // 반짝이
    const spk=(x,y,r)=>{g.fillStyle(0xffffff,.9);g.fillTriangle(x,y-r,x-2,y,x+2,y);g.fillTriangle(x,y+r,x-2,y,x+2,y);g.fillTriangle(x-r,y,x,y-2,x,y+2);g.fillTriangle(x+r,y,x,y-2,x,y+2);};
    spk(cx-98,110,7);spk(cx+104,150,6);spk(cx-92,232,5);spk(cx+96,250,5);
    g.generateTexture('toiletbase',340,346);g.destroy();}
  createWorld(){
    this.makeTexFx();this.makeEnemyTextures();this.makeBaseTexture();
    this.cameras.main.setBackgroundColor('#a9e8f3');this.sky=this.add.rectangle(W/2,H/2,W,H,0xa9e8f3).setDepth(0);
    this.wallTiles=this.add.tileSprite(W/2,(BASE_LINE-40)/2,W,BASE_LINE-40,'btile').setDepth(.4).setAlpha(.16);
    this.groundBand=this.add.rectangle(W/2,BASE_LINE+90,W,300,0x577a45).setDepth(1);this.groundEdge=this.add.rectangle(W/2,BASE_LINE+30,W,10,0x31572c).setDepth(1);
    this.floorTiles=this.add.tileSprite(W/2,BASE_LINE+90,W,300,'btile').setDepth(1.1).setAlpha(.12);
    this.atmos=this.add.image(W/2,H/2,'vgrad').setDisplaySize(W,H).setDepth(2);
    this.dangerLine=this.add.rectangle(W/2,BASE_LINE,W,4,0xff5470,.5).setDepth(2.5);
    this.bubbles=[];for(let i=0;i<7;i++){const b=this.add.circle(Phaser.Math.Between(30,W-30),Phaser.Math.Between(0,BASE_LINE),Phaser.Math.Between(6,16),0xffffff,.1).setDepth(3);this.bubbles.push(b);this.tweens.add({targets:b,y:-40,duration:Phaser.Math.Between(6500,11000),delay:i*760,repeat:-1,onRepeat:()=>{b.x=Phaser.Math.Between(30,W-30);b.y=BASE_LINE+40},ease:'Sine.easeInOut'});this.tweens.add({targets:b,alpha:{from:.04,to:.15},duration:1700,yoyo:true,repeat:-1})}
    this.fx=this.add.particles(0,0,'__DEFAULT',{lifespan:420,speed:{min:40,max:170},scale:{start:.6,end:0},alpha:{start:.9,end:0},emitting:false}).setDepth(12);
    this.base=this.add.sprite(W/2,BASE_LINE+96,'toiletbase').setScale(.66).setOrigin(.5,.82).setDepth(6);
    this.vignette=this.add.rectangle(W/2,H/2,W,H,0xff2b2b,0).setDepth(14);
    this.comboGlow=this.add.rectangle(W/2,H/2,W-6,H-6,0x000000,0).setStrokeStyle(12,0xffb03a,0).setDepth(13);
  }
  makePoopTexture(){if(this.textures.exists('poop'))return;const cx=120,PI=Math.PI,
    body=g=>{
      // 귀여운 아기 변기
      g.fillStyle(0x0a2a40,.10);g.fillEllipse(cx,252,148,24);
      g.fillStyle(0xe0e9f1,1);g.fillEllipse(cx-54,246,46,24);g.fillEllipse(cx+54,246,46,24);
      g.fillStyle(0xe6eef5,1);g.fillRoundedRect(cx-88,122,176,130,52);
      g.fillStyle(0xf9fcff,1);g.fillRoundedRect(cx-82,116,150,118,48);
      g.fillStyle(0x4fb8ec,1);g.fillEllipse(cx,110,192,62);
      g.fillStyle(0x86d2f6,1);g.fillEllipse(cx,106,188,54);
      g.fillStyle(0x2b6f9e,1);g.fillEllipse(cx,110,122,38);
      g.fillStyle(0x57a6d6,1);g.fillEllipse(cx,110,104,28);
      g.fillStyle(0xcdecfc,.75);g.fillEllipse(cx-22,104,32,12);
      g.fillStyle(0xff9d9d,.6);g.fillCircle(cx-54,188,14);g.fillCircle(cx+54,188,14);
      g.fillStyle(0xffffff,1);g.fillCircle(cx-30,178,20);g.fillCircle(cx+30,178,20);
      g.fillStyle(0x2a2030,1);g.fillCircle(cx-27,183,11);g.fillCircle(cx+33,183,11);
      g.fillStyle(0xffffff,1);g.fillCircle(cx-33,177,4);g.fillCircle(cx+27,177,4);
      g.lineStyle(5,0x2a2030,1);g.beginPath();g.arc(cx+2,194,17,.15*PI,.85*PI,false);g.strokePath();
    },
    make=(key,extra)=>{const g=this.add.graphics();body(g);if(extra)extra(g);g.generateTexture(key,240,270);g.destroy()};
    make('poop');
    // 전사 — steel helmet + red crest + angry brows
    make('poop_warrior',g=>{g.fillStyle(0x99a3b2,1);g.fillEllipse(cx,42,132,80);g.fillStyle(0x7c8797,1);g.fillEllipse(cx,42,132,40);g.fillStyle(0x6b7480,1);g.fillRect(cx-68,46,136,14);g.fillStyle(0xc23b3b,1);g.fillRoundedRect(cx-8,-4,16,52,6);g.fillStyle(0x241812,1);g.fillTriangle(cx-42,90,cx-12,82,cx-42,98);g.fillTriangle(cx+42,90,cx+12,82,cx+42,98)});
    // 법사 — purple wizard hat + gold star
    make('poop_mage',g=>{g.fillStyle(0x4a2578,1);g.fillEllipse(cx,60,152,30);g.fillStyle(0x6b3fb0,1);g.fillTriangle(cx+8,2,cx-52,62,cx+56,62);g.fillStyle(0x572f92,1);g.fillTriangle(cx+8,2,cx-52,62,cx+4,62);const sx=cx+8,sy=24;g.fillStyle(0xffd24a,1);g.fillTriangle(sx,sy-10,sx-3,sy,sx+3,sy);g.fillTriangle(sx,sy+10,sx-3,sy,sx+3,sy);g.fillTriangle(sx-10,sy,sx,sy-3,sx,sy+3);g.fillTriangle(sx+10,sy,sx,sy-3,sx,sy+3)});
    // 궁수 — green headband + feather
    make('poop_archer',g=>{g.fillStyle(0x2f9d55,1);g.fillRect(cx-64,76,128,16);g.fillStyle(0x257c43,1);g.fillRect(cx-64,86,128,6);g.fillStyle(0x2f9d55,1);g.fillTriangle(cx-64,76,cx-86,82,cx-64,92);g.fillStyle(0x8be36a,1);g.fillTriangle(cx+52,74,cx+60,24,cx+72,72);g.fillStyle(0x2f9d55,1);g.fillRect(cx+58,40,4,36)});
  }
  createHero(){this.makePoopTexture();this.heroX=W/2;this.turretBase=this.add.circle(this.heroX,BASE_LINE-6,26,0x3a3350).setDepth(6);this.turret=this.add.rectangle(this.heroX,BASE_LINE-22,18,46,0x5a5570).setOrigin(.5,1).setStrokeStyle(3,0x2a2740).setDepth(7);this.hero=this.add.sprite(this.heroX,BASE_LINE-2,'poop',0).setScale(.5*ART_SCALE).setOrigin(.5,.92).setDepth(8);this.hero.setTint(LOOKS[this.settings.selected]?.tint||0xffffff);this.muzzle=this.add.circle(this.heroX,BASE_LINE-70,0,0xfff1a8,0).setDepth(10);this.aura=this.add.ellipse(this.heroX,BASE_LINE-30,98,132,0xffef99,0).setDepth(7).setVisible(false);this.auraOn=false}
  setJobLook(cls,big){
    const tex={warrior:'poop_warrior',mage:'poop_mage',archer:'poop_archer',berserker:'poop_berserker',archmage:'poop_archmage',sniper:'poop_sniper'}[cls]||'poop';
    const color={warrior:0xff7b4a,mage:0xb46bff,archer:0x4ad06a,berserker:0xffa15e,archmage:0xd5a2ff,sniper:0x93e7a2}[cls]||0xffe14d;
    this.hero.setTexture(tex);this.hero.clearTint();this.jobColor=color;this.auraBig=big;
    this.aura.setVisible(true).setFillStyle(color,.35);this.auraOn=true;
  }
  nearestEnemy(){let best=null,bd=1e9;for(const e of this.enemies){if(!e.active||e.y<8)continue;const d=Phaser.Math.Distance.Between(this.heroX,BASE_LINE-40,e.x,e.y);if(d<bd){bd=d;best=e}}return best}
  setHudVisible(on){this._hudShown=on;for(const o of (this.hudItems||[]))o?.setVisible?.(on)}
  // 레벨업·전직·상점·일시정지 오버레이는 HUD를 가리지 않아, 뒤로 WAVE·점수·기지HP·미션이 비쳐 지저분했다.
  // (타이틀과 종료 모달만 직접 숨기고 있었다.) 오버레이가 하나라도 열려 있으면 HUD 전체를 숨긴다.
  // update() 매 프레임 호출되므로 값이 바뀔 때만 실제로 적용한다.
  syncHud(){const want=this.state!=='ready'&&this.state!=='over'&&!this.overlayOpen()&&!this.reviveOverlay&&!this.adOverlay;
    if(want!==this._hudShown)this.setHudVisible(want);
    // 위 띠·아래 여백은 메인 카메라 뷰포트 바깥이라 화면(타이틀·상점 등) 배경이 닿지 않는다.
    // 어떤 화면이 떠 있느냐에 따라 색을 맞춰 줘야 경계선이 보이지 않는다.
    // 모든 오버레이 화면은 ui-screens.js 의 background() 가 같은 색(0xeaf9f5)으로 깔린다.
    const onScreen=!want, frame=onScreen?0xeaf9f5:null;
    if(frame!==this._frameColor){
      this._frameColor=frame;
      const th=THEMES[Phaser.Math.Clamp(Math.floor((this.wave-1)/3),0,THEMES.length-1)];
      this.bandFill?.setFillStyle(frame??th.sky);
      this.padFill?.setFillStyle(frame??th.ground);
      // 바닥 무늬는 플레이 화면에서만. 다른 화면에서는 여백이 그 화면 배경색이어야 한다.
      this.padShade?.setVisible(!onScreen);this.padTiles?.setVisible(!onScreen);
    }}
  rebuildArsenal(){const owned=this.settings.weaponsOwned||['basic'];let id=this.settings.weapon;if(!owned.includes(id))id=owned[0]||'basic';this.settings.weapon=id;const prev=(this.arsenal&&this.arsenal[0]&&this.arsenal[0].wp.id===id)?this.arsenal[0]:null,wp=WEAPONS.find(w=>w.id===id)||WEAPONS[0],lv=this.settings.weaponLevels[id]||0;this.arsenal=[{wp,lv,dmgMul:wp.dmg*(1+lv*0.10),bolts:wp.bolts+(id==='shotgun'?Math.floor(lv/3):0),pierce:wp.pierce+(id==='laser'?Math.floor(lv/2):0),miniR:72+(id==='grenade'?lv*10:0),fireFactor:wp.fire*((id==='basic'||id==='rapid')?(1-lv*0.04):1),lvlFireMul:prev?prev.lvlFireMul:1,lastFire:prev?prev.lastFire:0}];this.buildWeaponHud()}
  // ADS.touch(): 게임이 터치를 받았다 = 전체 화면 광고가 떠 있지 않다. 닫힘 신호를 놓쳤을 때의 복구용(src/ads.js).
  createInput(){this.input.on('pointerdown',pt=>{const cx=pt.x,cy=pt.y,p={x:pt.x,y:pt.y-BAND};ADS.touch();this.sound.unlock();if(this._uiTap){this._uiTap=false;return}if(this.overlayOpen())return;if(this.state==='ready'||this.state==='over')return;if(this.state!=='playing')return;if(p.y<HUD_BOTTOM+6)return;
    // 칸 아래쪽 강화 버튼을 눌렀으면 강화, 칸의 나머지를 눌렀으면 그 아이템을 쓴다.
    // 둘 다 아니면 누른 자리에 물폭탄을 던진다.
    const slot=this.slotAt(cx,cy);
    if(slot>=0){const r=SLOT_RECTS[slot];
      if(cy>=r.y+UP_DY&&cy<=r.y+UP_DY+UP_H&&Math.abs(cx-r.x)<=UP_W/2)this.upgradeSlot(slot);
      else this.activateSlot(slot);
      return}
    this.throwBomb(p.x,Phaser.Math.Clamp(p.y,HUD_BOTTOM+6,BASE_LINE-20))});this.pauseButton.on('pointerdown',e=>{this._uiTap=true;e.event?.stopPropagation?.();this.state==='paused'?this.resumeGame():this.pauseGame()})}
  overlayOpen(){return !!(this.shopOverlay||this.charOverlay||this.lbOverlay||this.weaponOverlay||this.pauseOverlay||this.jobOverlay||this.upOverlay||this.resetOverlay||this.langOverlay||this.attendOverlay||this.adBlocker)}
  addCoin(n){const amount=Math.max(1,Math.round(n*this.coinMult*(this.runCoinMul||1)*(this.adCoinMul||1)));this.coins+=amount;return amount} // 🪙은 판 안에서만 쓰는 지갑이라 저장하지 않는다
  punch(s=1.04){if(this.reducedMotion)return;this.cameras.main.zoomTo(s,90,'Sine.easeInOut',true);this.time.delayedCall(120,()=>{if(this.state==='playing')this.cameras.main.zoomTo(1,110)})}
  gainXp(n){this.xp+=n;while(this.xp>=this.xpNext){this.xp-=this.xpNext;this.levelUp()}}
  // 5레벨마다 무료 리롤이 1회 쌓인다.
  // 레벨업 요구치는 x1.5 였는데, 적 수는 선형으로만 늘어나 WAVE 10~20 구간에서 레벨이 3번밖에 안 올랐다.
  // (= 카드 쌓는 재미가 깊이 들어갈수록 말라붙음) base 5→10, 배수 1.5→1.2 로 바꿔 같은 구간에서 7번 오르게 했다.
  levelUp(){this.level++;this.xpNext=Math.ceil(this.xpNext*1.2);this.boltDmg+=1;if(this.level%5===0)this.rerolls++;if(this.level%2===0)for(const a of this.arsenal)a.lvlFireMul=Math.max(0.5,a.lvlFireMul*0.94);this.baseHp=Math.min(this.baseMax,this.baseHp+Math.round(this.baseMax*0.05));this.sound.win();this.punch(1.05);this.banner(`LEVEL UP! Lv.${this.level} ⚡`,'#59c2ff');if(!this.reducedMotion)this.cameras.main.flash(160,120,200,255);const jobLvl=(this.level>=5&&!this.job)||(this.level>=10&&this.job&&!this.job2);if(jobLvl)this.offerJob();else this.offerUpgrade();this.updateHud()}
  // 희귀도 가중치로 서로 다른 n장을 뽑는다. 전설일수록 드물게 나온다.
  drawCards(n=3){const taken=this.upsTaken||(this.upsTaken=[]),pool=UPCARDS.filter(u=>!(u.once&&taken.includes(u.id))),pick=[];
    while(pick.length<n&&pool.length){const total=pool.reduce((s,u)=>s+RARITY[u.r].weight,0);let roll=Math.random()*total,i=0;
      for(;i<pool.length-1;i++){roll-=RARITY[pool[i].r].weight;if(roll<=0)break}
      pick.push(pool.splice(i,1)[0])}
    return pick}
  takeUpgrade(u){this.upOverlay?.destroy();this.upOverlay=null;u.apply(this);if(u.once)(this.upsTaken||(this.upsTaken=[])).push(u.id);
    (this.upCounts||(this.upCounts={}))[u.id]=((this.upCounts[u.id]||0)+1); // 같은 카드를 몇 번 쌓았는지 카드에 ×N 으로 보여준다
    this.state='playing';this.lastSpawn=this.time.now;this.lastFire=this.time.now;for(const a of this.arsenal)a.lastFire=this.time.now;this.sound.win();this.punch(1.06);this.banner(`${u.icon} ${t(u.name)}!`,RARITY[u.r].hex);if(!this.reducedMotion)this.cameras.main.flash(200,255,235,150);this.updateHud()}
  applyJob(id,first){if(first)this.job=id;else this.job2=id;
    if(id==='warrior'){this.jobDmgMul*=1.6;this.baseMax+=40;this.baseHp+=40}
    else if(id==='mage'){this.jobExplode=true}
    else if(id==='archer'){this.jobFireMul*=0.55;this.jobPierceMin=Math.max(this.jobPierceMin,2)}
    else if(id==='berserker'){this.jobDmgMul*=1.5;this.jobHeal=true}
    else if(id==='archmage'){this.jobExplode=true;this.jobExplodeBig=true;this.bombR=Math.round(this.bombR*1.2)}
    else if(id==='sniper'){this.jobPierceMin=99;this.jobFireMul*=0.7}
    this.jobOverlay?.destroy();this.jobOverlay=null;this.state='playing';this.lastSpawn=this.time.now;this.lastFire=this.time.now;
    this.setJobLook(id,!first);
    const nm=(JOBS1.find(j=>j.id===id)||Object.values(JOBS2).find(j=>j.id===id))?.name||t('전직');this.banner('⚡ '+t('{job} 각성!',{job:nm}),'#ffe14d');this.punch(1.06);if(!this.reducedMotion)this.cameras.main.flash(220,255,235,150);this.updateHud()}
  miniBlast(x,y,r){r=r||72;const ring=this.add.circle(x,y,8,0x9c5cff,.5).setStrokeStyle(4,0xd7b3ff).setDepth(13);this.tweens.add({targets:ring,radius:r,alpha:0,duration:260,onComplete:()=>ring.destroy()});if(!this.reducedMotion)this.fx.emitParticleAt(x,y,10);for(const e of[...this.enemies]){if(Phaser.Math.Distance.Between(x,y,e.x,e.y)<=r)this.hitEnemy(e,Math.max(1,Math.round(this.boltDmg*0.8)),e.x,e.y)}}
  killPop(x,y,color){if(this.reducedMotion)return;const ring=this.add.circle(x,y,6,color,0).setStrokeStyle(4,color,.95).setDepth(11);this.tweens.add({targets:ring,radius:36,alpha:0,duration:250,ease:'Cubic.easeOut',onComplete:()=>ring.destroy()});const fl=this.add.circle(x,y,15,0xffffff,.85).setDepth(11);this.tweens.add({targets:fl,alpha:0,scale:1.9,duration:170,onComplete:()=>fl.destroy()})}
  explode(x,y){this.sound.boom();this.sound.vibrate([30,20,40]);this.punch(1.06);const ring=this.add.circle(x,y,10,0xffef99,.55).setStrokeStyle(6,0xff9c3d).setDepth(13),ring2=this.add.circle(x,y,10,0x000000,0).setStrokeStyle(3,0xffffff,.8).setDepth(13);this.tweens.add({targets:ring,radius:this.bombR,alpha:0,duration:340,onComplete:()=>ring.destroy()});this.tweens.add({targets:ring2,radius:this.bombR*1.15,alpha:0,duration:420,onComplete:()=>ring2.destroy()});if(!this.reducedMotion){this.fx.emitParticleAt(x,y,24);this.cameras.main.shake(150,.008);this.cameras.main.flash(90,255,220,140)}let hits=0;for(const e of[...this.enemies]){if(Phaser.Math.Distance.Between(x,y,e.x,e.y)<=this.bombR){this.hitEnemy(e,this.bombDmg,e.x,e.y);hits++}}if(hits>=3)this.floatText(x,y-30,t('💥 {n}마리!',{n:hits}),0xffd24a)}
  // 배너는 depth 35 라 종료/부활 모달(30~32) 위에 그려진다. 죽는 순간 떠 있던 배너가
  // '기지 함락!' 제목과 겹쳐 보여서, 모달을 띄울 때 남은 배너를 먼저 치운다.
  // 웨이브 시작 배너와 '이번 판 아이템' 배너가 같은 틱에 둘 다 y=300 으로 떠서 글자가 겹쳐 읽히지 않았다.
  // y를 직접 준 배너는 그 자리에 두고, 기본 배너는 살아 있는 배너 수만큼 아래 슬롯으로 밀어 겹침을 막는다.
  // 글자색은 반드시 밝은 색을 넘길 것. 외곽선이 어두운 남색(#102238)이라, 어두운 글자색을 주면
  // 글자와 테두리가 같이 묻혀 배경 위에서 흐릿한 덩어리로만 보인다(일반 WAVE 배너가 그랬다).
  banner(label,color,y){const live=(this.liveBanners||=[]).length,by=y||(300+Math.min(live,2)*54);const txt=this.add.text(W/2,by,label,{fontSize:'34px',fontStyle:'900',color:color||'#70e1a1',stroke:'#102238',strokeThickness:7,align:'center'}).setOrigin(.5).setDepth(35);(this.liveBanners||=[]).push(txt);const done=()=>{const i=this.liveBanners.indexOf(txt);if(i>=0)this.liveBanners.splice(i,1);txt.destroy()};this.tweens.add({targets:txt,scale:{from:.6,to:1.1},duration:260,yoyo:true,onComplete:()=>this.tweens.add({targets:txt,alpha:0,y:txt.y-40,delay:450,duration:450,onComplete:done})})}
  clearBanners(){for(const t of [...(this.liveBanners||[])])t?.destroy?.();this.liveBanners=[]}
  floatText(x,y,label,color){const txt=this.add.text(x,y,label,{fontSize:'19px',fontStyle:'900',color:`#${color.toString(16).padStart(6,'0')}`,stroke:'#fff',strokeThickness:4}).setOrigin(.5).setDepth(20);this.tweens.add({targets:txt,y:y-46,alpha:0,duration:650,onComplete:()=>txt.destroy()})}
  missionValue(m){const p=this.settings.dailyProgress||{};return (p[m.id]||0)+m.value(this)}
  /* W11 부터 일부 적을 엘리트로 만든다. 숫자(체력·속도 배수)만 올리면 후반이 순수 DPS 체크가
     되는데, 변종은 '어떻게 상대할지'를 바꾼다 — 단단한 놈은 폭탄, 빠른 놈은 얼리기 식으로.
     한눈에 알아보게 조금 크게 그리고 색 고리를 둘러 준다. 보상도 3배라 잡을 맛이 있다. */
  makeElite(e,w){if(e.boss||Math.random()>=eliteChance(w))return;
    const kind=Phaser.Utils.Array.GetRandom(ELITE_KINDS),color={shield:0x6fa8ff,swift:0xffd24a,splitter:0xc77bff}[kind];
    e.elite=kind;e.baseScale*=1.18;e.setScale(e.baseScale);
    if(kind==='shield'){e.hp=Math.round(e.hp*ELITE_HP_MUL);e.maxHp=e.hp}
    else if(kind==='swift')e.speed*=ELITE_SPEED_MUL;
    else e.eliteSplit=true;
    e.reward3x=true;
    e.ring=this.add.circle(e.x,e.y,30,color,.18).setStrokeStyle(3,color,.75).setDepth(6);}
  addBars(e,w){e.barBg=this.add.rectangle(e.x,e.y,w+2,6,0x000000,.55).setDepth(8).setVisible(false);e.bar=this.add.rectangle(e.x,e.y,w,4,0x37c871).setOrigin(.5).setDepth(9).setVisible(false);e.barW=w}
  spawnEnemy(){const w=this.wave,pool=['germ','germ','spore'];if(w>=2)pool.push('fly','paper','roll','soap','tissuer');if(w>=3)pool.push('slime','fart','truck','mosquito','tissueb','plunger');if(w>=4)pool.push('roach','fly','sink','soap','mosquito');if(w>=6)pool.push('roach','slime','sink','plunger','tissuer');const key=Phaser.Utils.Array.GetRandom(pool),spec=ENEMIES[key],hp=Math.round(spec.hp*enemyHpMul(w)),e=this.add.sprite(Phaser.Math.Between(70,W-70),SPAWN_TOP,spec.tex).setScale(spec.scale*ART_SCALE).setDepth(7);e.spec=spec;e.tintColor=spec.tint;e.hp=hp;e.maxHp=hp;e.baseScale=spec.scale*ART_SCALE;e.speed=spec.speed*enemySpeedMul(w);e.seed=Phaser.Math.Between(0,628)/100;e.spin=spec.noSpin?0:Phaser.Math.Between(-14,14)/10;this.makeElite(e,w);e.setAlpha(0);this.tweens.add({targets:e,alpha:1,duration:180});this.addBars(e,e.elite?46:38);this.enemies.push(e);if(key==='truck')this.warnEntrance(t('⚠️ 정화조차 출현!'),'#ffd24a')}
  warnEntrance(label,color){const now=this.time.now;if(now-(this._lastWarnEnt||0)<2200)return;this._lastWarnEnt=now;this._slowUntil=now+450;this.sound.warn?.();this.sound.vibrate?.([40,30,40]);if(!this.reducedMotion){this.cameras.main.flash(200,255,60,60);this.cameras.main.shake(200,.006)}const txt=this.add.text(W/2,220,label,{fontSize:'30px',fontStyle:'900',color:color||'#ff3b6b',stroke:'#2a0a12',strokeThickness:7}).setOrigin(.5).setDepth(30);(this.liveBanners||=[]).push(txt);this.tweens.add({targets:txt,scale:{from:1.3,to:1},duration:250,ease:'Back.easeOut'});this.tweens.add({targets:txt,alpha:0,y:188,delay:750,duration:400,onComplete:()=>{const i=this.liveBanners.indexOf(txt);if(i>=0)this.liveBanners.splice(i,1);txt.destroy()}})}
  // kind: 'mini'(첫 보스) · 'big'(5웨이브마다) · 'septic'(10웨이브마다). balance.js 의 bossKind() 가 정한다.
  spawnBoss(kind){const w=this.wave,septic=kind==='septic',big=kind==='big'||septic;
    const tex=septic?'e_boss_septic':kind==='big'?'e_bossbig':'e_boss',sc=septic?.92:kind==='big'?.8:.58;
    const hp=septic?140+w*30:kind==='big'?90+w*22:28+w*12,tint=septic?0x9c7a34:kind==='big'?0x7a1fff:0xe23bb0;
    const e=this.add.sprite(W/2,-70,tex).setScale(sc*ART_SCALE).setDepth(7);
    e.spec={dmg:septic?60:kind==='big'?46:26,reward:septic?70+w*4:kind==='big'?45+w*3:16+w*2,r:septic?74:kind==='big'?62:46};
    e.tintColor=tint;e.hp=hp;e.maxHp=hp;e.baseScale=sc*ART_SCALE;e.speed=septic?26+w*0.5:kind==='big'?30+w*0.7:24+w*0.6;e.boss=true;e.big=big;e.kind=kind;
    this.addBars(e,septic?104:kind==='big'?92:62);this.enemies.push(e);
    this.warnEntrance(septic?t('👑 웅장한 정화조 강림!'):kind==='big'?t('⚠️ 대형 보스 접근!'):t('⚠️ 보스 접근!'),septic?'#ffd24a':'#ff3b6b')}
  fireWeapon(a){const best=this.nearestEnemy();if(!best)return;const n=a.bolts+(this.runBolts||0);for(let k=0;k<n;k++){const off=n>1?((k/(n-1))-0.5)*(a.wp.spread||0.24):0;this.fireBolt(a,best,off)}}
  fireBolt(a,best,spread){const wp=a.wp,sx=this.heroX,sy=BASE_LINE-46,ang=Phaser.Math.Angle.Between(sx,sy,best.x,best.y)+(spread||0),b=this.add.circle(sx,sy,wp.size+(this.runBoltSize||0),wp.color).setDepth(10);b.setStrokeStyle(3,0xffffff,.7);b.vx=Math.cos(ang)*940;b.vy=Math.sin(ang)*940;b.dmg=Math.max(1,Math.round(this.boltDmg*a.dmgMul*this.jobDmgMul*(this.runDmg||1)));b.pierceLeft=(Math.max(a.pierce,this.jobPierceMin)||1)+(this.runPierce||0);b.explode=wp.explode||this.runExplode;b.miniR=a.miniR;this.bolts.push(b);this.sound.shoot();if(!this.reducedMotion){this.muzzle.setPosition(sx+Math.cos(ang)*20,sy+Math.sin(ang)*20).setRadius(14).setFillStyle(wp.color,.95).setAlpha(1);this.tweens.add({targets:this.muzzle,alpha:0,duration:80,onComplete:()=>this.muzzle.setRadius(0)});this.tweens.add({targets:this.turret,scaleY:{from:.85,to:1},duration:90})}}
  hitEnemy(e,dmg,x,y){e.hp-=dmg;if(e.hp>0)this.sound.hit();e.setTintFill(0xffffff);e.y-=e.boss?1:5;this.time.delayedCall(55,()=>{if(e.active)e.clearTint()});if(!this.reducedMotion){this.fx.emitParticleAt(x||e.x,y||e.y,2);if(e.active&&e.hp>0)this.tweens.add({targets:e,baseScale:{from:e.baseScale*1.16,to:e.baseScale},duration:110})}if(e.hp<=0)this.killEnemy(e)}
  killEnemy(e){const i=this.enemies.indexOf(e);if(i>=0)this.enemies.splice(i,1);e.bar?.destroy();e.barBg?.destroy();e.ring?.destroy();this.kills++;this.streak++;this.streakAt=this.time.now;// 보스가 5웨이브마다로 줄어든 만큼, 보스 1마리의 경험치·점수를 올려 성장 속도를 맞춘다.
    this.gainXp(e.boss?(e.kind==='septic'?14:e.kind==='big'?10:6):1);const mult=1+Math.floor(this.streak/5);
    this.score+=(e.boss?(e.kind==='septic'?320:e.kind==='big'?200:70):10)*mult;const c=this.addCoin(e.spec.reward*(e.reward3x?3:1));if(this.jobHeal)this.baseHp=Math.min(this.baseMax,this.baseHp+2);this.sound.kill(!!e.boss);if(!this.reducedMotion){this.fx.emitParticleAt(e.x,e.y,e.boss?(e.big?30:18):12);this.killPop(e.x,e.y,e.tintColor||0xffffff);if(e.boss||this.streak%4===0)this.cameras.main.shake(70,e.boss?0.006:0.0028)}this.floatText(e.x,e.y-8,e.boss?t('보스 처치! +🪙{c}',{c}):`+🪙${c}`,e.boss?0xffd24a:0x9be7a0);if(this.streak>0&&this.streak%10===0){this.floatText(this.heroX,BASE_LINE-120,t('🔥 {n}연속!',{n:this.streak}),0xff9e3d);this.punch(1.04)}if(e.boss){this.repairs++;this.floatText(this.base.x,BASE_LINE-20,t('🔧 수리 +1'),0x70e1a1);this.punch(e.big?1.07:1.04);if(e.big&&!this.reducedMotion)this.cameras.main.flash(180,255,240,150)}if(e.spec.split||e.eliteSplit){const sp=ENEMIES.germ;for(let k=0;k<2;k++){const me=this.add.sprite(e.x+(k?22:-22),e.y,sp.tex).setScale(sp.scale*.66*ART_SCALE).setDepth(7);me.spec=sp;me.tintColor=sp.tint;me.hp=3;me.maxHp=3;me.baseScale=sp.scale*.66*ART_SCALE;me.speed=120;me.seed=Phaser.Math.Between(0,628)/100;me.spin=Phaser.Math.Between(-30,30)/10;this.addBars(me,26);this.enemies.push(me)}}e.destroy();this.updateHud()}
  throwBomb(x,y){if(this.time.now<this.bombReadyAt)return;if(this.bombTip){this.bombTip.destroy();this.bombTip=null;this.settings.seenBombTip=true;this.persistSettings()}this.bombReadyAt=this.time.now+this.bombCd;this.bombsUsed++;this.explode(x,y);this.updateHud()}
  baseHit(e){const i=this.enemies.indexOf(e);if(i>=0)this.enemies.splice(i,1);e.bar?.destroy();e.barBg?.destroy();e.ring?.destroy();const dmg=e.spec.dmg*(e.elite?ELITE_DMG_MUL:1);this.baseHp-=dmg;this.streak=0;this.sound.hurt();this.sound.vibrate([50,40,50]);if(!this.reducedMotion){this.cameras.main.shake(180,.014);this.cameras.main.flash(140,255,80,80)}this.floatText(this.base.x,BASE_LINE+10,`-${dmg}`,0xff5470);e.destroy();this.updateHud();if(this.baseHp<=0)this.gameOver()}
  startWave(){this.wave++;this.state='playing';this.waveStartCoins=this.coins;const kind=bossKind(this.wave);this.toSpawn=waveSpawnCount(this.wave);this.spawnGap=waveSpawnGap(this.wave);this.lastSpawn=this.time.now;
    // 보스는 5웨이브마다만. 사이 웨이브는 잡졸만 나와 보스전이 '사건'으로 느껴진다.
    if(kind)this.spawnBoss(kind);
    this.banner(kind==='septic'?t('👑 정화조 보스! WAVE {w}',{w:this.wave}):kind?t('⚠️ 보스 등장! WAVE {w}',{w:this.wave}):`WAVE ${this.wave}`,kind==='septic'?'#ffd24a':kind?'#ff7b89':'#ffffff');this.applyTheme(Math.floor((this.wave-1)/3));if(this.wave===1&&!this.settings.seenBombTip)this.showBombTip();
    // 이번 웨이브에 열리는 칸이 있으면 알려 준다. 웨이브 배너와 겹치지 않게 조금 늦춘다.
    const opened=(this.slots||[]).filter(s=>s.openAt===this.wave&&s.kind!=='bomb');
    if(opened.length)this.time.delayedCall(1100,()=>{if(this.state==='playing')this.banner(t('🔓 새 아이템: {list}',{list:opened.map(s=>t(s.name)).join(' · ')}),'#ffd166')});
    this.updateHud()}
  showBombTip(){if(this.bombTip)return;const c=this.bombTip=this.add.container(W/2,470).setDepth(36);const t1=this.add.text(0,0,'👆',{fontSize:'56px'}).setOrigin(.5);const t2=this.add.text(0,66,t('화면을 탭해\n💣 폭탄을 던져요!'),{fontSize:'21px',fontStyle:'900',color:'#fff',stroke:'#102238',strokeThickness:6,align:'center',lineSpacing:6}).setOrigin(.5);c.add([t1,t2]);this.tweens.add({targets:c,scale:{from:.9,to:1.08},duration:600,yoyo:true,repeat:-1})}
  // 웨이브를 클리어하면 멈추지 않고 짧은 연출만 두고 다음 웨이브로 넘어간다.
  // 예전에는 정산 오버레이가 매 웨이브 흐름을 끊었다. 거기 있던 기능은 각자 제자리로 옮겼다:
  //   💎 영구 강화 → 타이틀 + 일시정지,  🔫 무기 → 일시정지(타이틀엔 이미 있음),
  //   🎬 광고 보상 → 게임오버의 '💎 2배'.
  betweenWaves(){this.state='intermission';this.bombTip?.destroy();this.bombTip=null;
    this.settings.dailyProgress.wave=Math.max(this.settings.dailyProgress.wave||0,this.wave);
    const heal=Math.round(this.baseMax*clearHealPct(this.wave));this.baseHp=Math.min(this.baseMax,this.baseHp+heal);save(this.settings);
    this.banner(t('WAVE {w} 클리어!   ❤️+{h}',{w:this.wave,h:heal}),'#70e1a1',268);
    this.updateHud();
    // 이 1.15초 동안은 state 가 'intermission' 이라 update() 가 멈춰 있다(일시정지도 막힘).
    this.time.delayedCall(1150,()=>{if(this.state==='intermission')this.startWave()})}
  // ---------- flow ----------
  startGame(){if(this.state==='over')return this.scene.restart({autoStart:true});this.beginPlay()}
  beginPlay(){this.setHudVisible(true);this.hideBannerAd();this.attendOverlay?.destroy();this.attendOverlay=null;
    // 판 길이(전면광고를 미룰지 판단)와 광고로 받은 코인 배수. 다음 리워드도 판 시작할 때 미리 받아 둔다.
    this.runStartedAt=Date.now();this.adCoinMul=this._nextCoinBoost?AD_COIN_BOOST:1;this._nextCoinBoost=false;ADS.preloadReward();
    if(this.adCoinMul>1)this.time.delayedCall(1700,()=>{if(this.state==='playing')this.banner(t('🪙 코인 {x}배 적용!',{x:AD_COIN_BOOST}),'#ffd166')});
    this.shopOverlay?.destroy();this.shopOverlay=null;this.charOverlay?.destroy();this.charOverlay=null;this.lbOverlay?.destroy();this.lbOverlay=null;this.weaponOverlay?.destroy();this.weaponOverlay=null;this.overlay?.destroy();this.overlay=null;this.diagnostics.start();this.diagnosticTick||=this.time.addEvent({delay:100,loop:true,callback:()=>this.diagnostics.sample(this.wave,this.state==='playing'?'playing':this.state,false,this.score+this.kills*0.001+0.001)});this.settings.seenTutorial=true;this.persistSettings();this.pickSlots();this.startWave()}
  /* 네 칸을 채운다. 물폭탄은 반드시 한 칸 차지하고, 나머지 세 칸은 특수 아이템 4종 중 3종을
     뽑아 넣는다. 칸 순서까지 섞어서 어느 자리에 무엇이 오는지 판마다 달라진다. */
  pickSlots(){const picked=Phaser.Utils.Array.Shuffle(SPECIALS.slice()).slice(0,3);
    const built=[{kind:'bomb',name:t('물폭탄'),icon:'💣',color:0x9c5cff},
      ...picked.map(s=>({kind:'special',spec:s,name:s.name,icon:s.icon,color:s.color}))];
    // 해제 순서는 배열 순서(물폭탄 먼저)로 주고, 자리만 섞는다. 어느 칸이 언제 열릴지도 판마다 다르다.
    built.forEach((s,i)=>{s.openAt=SLOT_OPEN_AT[i]});
    this.slots=Phaser.Utils.Array.Shuffle(built);
    for(const s of this.slots){s.readyAt=0;s.lv=0}
    this.applyBombLevel();
    this.banner(t('🎁 이번 판 아이템: {list}',{list:picked.map(s=>t(s.name)).join(' · ')}),'#59c2ff');this.updateActionHud()}
  /* 물폭탄 강화는 explode() 가 읽는 this.bombDmg/bombR 에 미리 반영해 둔다.
     explode 안에서 매번 레벨을 곱하지 않으므로, 강화 시점에 한 번만 계산하면 된다. */
  applyBombLevel(){const lv=this.slots?.find(s=>s.kind==='bomb')?.lv||0;
    this.bombDmg=Math.round(this.bombDmgBase*(1+lv*.22));this.bombR=Math.round(this.bombRBase*(1+lv*.1))}
  /* 기지 수리. 쿨다운이 아니라 '횟수'다 — 12초마다 또박또박 차오르면 쉬운 구간이 무적이 되고
     어려운 구간에서는 어차피 못 따라간다. 횟수로 두면 '지금 쓸까 아껴둘까'가 결정이 된다.
     판 시작 1회, 보스를 잡을 때마다 +1. */
  repairBase(){if(this.state!=='playing')return;
    // 남은 횟수가 없으면 🪙로 한 번 산다. 후반에 넘치는 코인이 갈 곳이기도 하다.
    if(this.repairs<=0){const cost=repairBuyCost(this.repairsBought||0);
      if(this.coins<cost){this.floatText(this.base.x,BASE_LINE+6,t('🪙{c} 필요해요',{c:cost}),0xffc23d);return}
      this.coins-=cost;this.repairsBought=(this.repairsBought||0)+1;this.repairs++;this.sound.coin();
      this.floatText(this.base.x,BASE_LINE+6,t('🔧 수리 구매!'),0xffc23d);this.updateHud();return}
    if(this.baseHp>=this.baseMax){this.floatText(this.base.x,BASE_LINE+6,t('아직 멀쩡해요!'),0x9bd7e7);return}
    this.repairs--;this.baseHp=Math.min(this.baseMax,this.baseHp+Math.round(this.baseMax*.35));
    this.sound.special('heal');this.floatText(this.base.x,BASE_LINE+6,t('🔧 수리!'),0x5cff9e);this.banner(t('🔧 기지 수리!'),'#70e1a1');
    this.updateHud()}
  /* 🪙로 그 칸의 아이템을 한 단계 올린다. 모자라거나 만렙이면 아무 일도 없다. */
  upgradeSlot(i){const slot=this.slots?.[i];if(!slot||slot.lv>=ITEM_MAX||this.wave<slot.openAt)return;
    const cost=itemUpCost(slot.lv);if(this.coins<cost)return;
    this.coins-=cost;slot.lv++;this.sound.coin();
    if(slot.kind==='bomb')this.applyBombLevel();
    const r=SLOT_RECTS[i];this.floatText(r.x,BASE_LINE-120,`${t(slot.name)} Lv.${slot.lv}!`,slot.color);
    this.updateHud();this.updateActionHud()}
  /* 탭한 캔버스 좌표가 어느 칸인지. 그림과 같은 slotRects 를 쓰므로 둘이 어긋날 수 없다. */
  slotAt(cx,cy){return SLOT_RECTS.findIndex(r=>Math.abs(cx-r.x)<=CARD_W/2&&cy>=r.y&&cy<=r.y+CARD_H)}
  activateSlot(i){const slot=this.slots?.[i];if(!slot||this.state!=='playing'||this.wave<slot.openAt)return;
    if(slot.kind!=='bomb'){this.activateSpecial(slot);return}
    // 물폭탄 칸은 가장 가까운 적에게 던진다. 적이 없으면 쿨다운을 버리지 않는다.
    const tgt=this.nearestEnemy();if(tgt)this.throwBomb(tgt.x,Phaser.Math.Clamp(tgt.y,HUD_BOTTOM+6,BASE_LINE-20))}
  activateSpecial(slot){if(this.state!=='playing'||!slot?.spec)return;if(this.time.now<slot.readyAt)return;slot.readyAt=this.time.now+slot.spec.cd;const id=slot.spec.id;this.sound.special(id);this.punch(1.04);
    // 강화 1레벨마다: 총알비 탄 +5, 번개 배수 +0.8, 얼리기 +0.7초, 회복 +7%p
    const lv=slot.lv||0,tag=lv?` Lv.${lv}`:'';
    if(id==='rain'){const n=16+lv*5;for(let k=0;k<n;k++){const x=Phaser.Math.Between(40,W-40),b=this.add.circle(x,120,6,0x9ad0ff).setStrokeStyle(3,0xffffff,.8).setDepth(10);b.vx=0;b.vy=780;b.dmg=Math.max(2,Math.round(this.boltDmg*(1.1+lv*.25)));b.pierceLeft=1;this.bolts.push(b)}this.banner(t('🌧️ 총알비!')+tag,'#59c2ff')}
    else if(id==='bolt'){if(!this.reducedMotion)this.cameras.main.flash(160,255,240,150);this.cameras.main.shake(160,.006);for(const e of[...this.enemies])this.hitEnemy(e,Math.max(3,Math.round(this.boltDmg*(3+lv*.8))),e.x,e.y);this.banner(t('⚡ 번개!')+tag,'#ffe14d')}
    else if(id==='freeze'){this.freezeUntil=this.time.now+3200+lv*700;if(!this.reducedMotion)this.cameras.main.flash(140,150,220,255);this.banner(t('❄️ 얼리기!')+tag,'#7fdfff')}
    // 물내리기: 기지 앞까지 온 적을 위로 쓸어 올린다. 피해는 없지만 누수를 직접 되돌려,
    // 회복을 빼고도 '밀렸을 때 되돌릴 수단'이 남는다.
    else if(id==='flush'){const push=170+lv*40;for(const e of this.enemies){if(e.boss)continue;e.y=Math.max(SPAWN_TOP,e.y-push)}
      if(!this.reducedMotion)this.cameras.main.flash(140,150,210,255);this.banner(t('🌀 물내리기!')+tag,'#6fb6ff')}
    // 솔질: 기지 둘레만 쓸어 담는다. 사거리가 짧은 대신 자주 쓸 수 있는 근접 정리기.
    else if(id==='spin'){const r=200+lv*25,dmg=Math.max(3,Math.round(this.boltDmg*(1.8+lv*.4)));
      const ring=this.add.circle(this.heroX,BASE_LINE-20,10,0xffd9a8,.4).setStrokeStyle(5,0xffa35e).setDepth(12);
      this.tweens.add({targets:ring,radius:r,alpha:0,duration:320,onComplete:()=>ring.destroy()});
      for(const e of[...this.enemies])if(Phaser.Math.Distance.Between(this.heroX,BASE_LINE-20,e.x,e.y)<=r)this.hitEnemy(e,dmg,e.x,e.y);
      this.banner(t('🧹 솔질!')+tag,'#ffa35e')}
    this.updateHud()}
  quitToStart(){this.pauseOverlay?.destroy();this.pauseOverlay=null;this.settleRun();this.state='over';this.scene.restart({autoStart:false})}
  resumeGame(){if(this.state!=='paused')return;this.pauseOverlay?.destroy();this.pauseOverlay=null;this.state='playing';this.lastSpawn=this.time.now}
  gameOver(){if(this.state==='over'||this.state==='dying')return;this.bombTip?.destroy();this.bombTip=null;this.jobOverlay?.destroy();this.jobOverlay=null;this.upOverlay?.destroy();this.upOverlay=null;if(!this.revived){this.showReviveOffer();return}this.commitGameOver()}
  // 종료 모달은 y 215~645 만 덮어서 상단 점수·WAVE와 하단 버튼·힌트가 그대로 노출됐다.
  // 최종 기록은 모달이 다시 적어주므로 HUD는 숨긴다.
  // 카운트다운 만료와 '그만할래요' 탭이 같은 프레임에 겹치면 declineRevive()가 두 번 돌아
  // 모달이 겹쳐 그려지고 랭킹에도 같은 기록이 두 번 올라갔다.
  commitGameOver(){if(this.state==='over')return;this.state='over';this.setHudVisible(false);this.clearBanners();for(const b of this.bolts)b.destroy();this.bolts=[];for(const e of this.enemies){e.bar?.destroy();e.barBg?.destroy()}this.showEnd();this.showBannerAd()} // 배너는 결과 화면이 게임 화면을 덮은 뒤에
  declineRevive(){this.reviveTimer?.remove();this.reviveTimer=null;this.reviveOverlay?.destroy();this.reviveOverlay=null;this.commitGameOver()}
  /* 부활 광고. 부활 화면은 광고 결과가 나올 때까지 그대로 둔다 — 예전에는 먼저 지웠는데, 광고를
     중간에 닫으면 결과가 영영 돌아오지 않아(src/ads.js 머리말) 아무 UI 도 없는 화면에 갇혔다. */
  watchAdRevive(){if(this.state!=='dying'||this.adBlocker)return;this.reviveTimer?.remove();this.reviveTimer=null;
    const clear=()=>{this.reviveOverlay?.destroy();this.reviveOverlay=null};
    this.showAd(()=>{clear();this.doRevive()},()=>{clear();this.commitGameOver();this.banner(t('광고를 끝까지 봐야 부활돼요'),'#ffd24a',170)})}
  // 광고 초기화. 판마다 create() 가 부르지만 실제 초기화는 한 번뿐이다(ADS.init 이 같은 약속을 돌려준다).
  initAdMob(){ADS.init().then(()=>{if(this.state==='over')this.showBannerAd()})}
  // 배너는 결과(게임오버) 화면에서만 띄운다. 첫 화면과 플레이 중에는 내린다.
  // 부르는 쪽이 아니라 여기서 화면 상태를 본다 — 나중에 누가 어디서 부르든 플레이 중에는 못 띄운다.
  showBannerAd(){if(this.state==='over')ADS.showBanner()}
  hideBannerAd(){ADS.hideBanner()}
  /* 전체 화면 광고를 받거나 띄우는 동안 화면 입력을 막는다. 리워드는 미리 받아 두지만 못 받아 둔
     때에는 누른 뒤 몇 초를 기다려야 하는데, 그 사이에 다른 버튼(예: 다시 지키러 가기)을 누르면
     새 판 도중에 광고가 뜬다. label 을 주면 가운데에 안내를 띄운다. */
  adBlock(on,label){
    this.adBlocker?.destroy();this.adBlocker=null;if(!on)return;
    const c=this.adBlocker=this.add.container(0,0).setDepth(80);
    c.add(this.add.rectangle(W/2,H/2,W,H,0xffffff,.001).setInteractive());
    if(label)c.add(this.add.text(W/2,H/2,label,{fontSize:'17px',fontStyle:'bold',color:'#264c57',backgroundColor:'#f4fffcf2',padding:{x:18,y:10}}).setOrigin(.5))}
  /* 결과 화면의 '다시 지키러 가기'. 전면광고 차례면 광고가 '닫힌 뒤에' 새 판을 시작한다.
     예전에는 누르는 순간 광고를 받기 시작하고 곧장 새 판을 열어서, 광고가 WAVE 1 도중에 화면을
     덮었다 — 빈 화면 탭이 물폭탄인 게임이라 그때의 탭이 광고에 꽂혔다. */
  async retryRun(){
    if(this.adBlocker||this.state!=='over')return;
    if(ADS.interstitialDue({runSeconds:((this.runEndedAt||0)-(this.runStartedAt||0))/1000,runsPlayed:this.runsPlayed()})){
      this.adBlock(true);await ADS.showInterstitial();this.adBlock(false)}
    if(this.state==='over')this.startGame()}
  /* 리워드 광고. 광고가 닫힌 뒤에 결과에 따라 cb(끝까지 봄) 나 onNoReward(중간에 닫음)를 부른다.
     띄울 광고가 없으면(웹·개발 빌드, 광고 없음) 예전처럼 3초짜리 대체 화면 뒤에 보상을 준다. */
  async showAd(cb,onNoReward){
    if(this.adBlocker)return;
    this.adBlock(true,t('광고 불러오는 중…'));
    const r=await ADS.showRewarded();
    this.adBlock(false);
    if(r==='busy')return;
    if(r==='rewarded'){cb&&cb();return}
    if(r==='closed'){if(onNoReward)onNoReward();else this.banner(t('광고를 끝까지 봐야 보상이 지급돼요'),'#ffd24a',170);return}
    this.showAdFallback(cb)}
  // ── 광고로 받는 보상 ──
  // 지금까지 끝낸 판 수. 이 값을 기록하기 전부터 하던 사람은 저장된 기록 수(최대 10개)로 대신한다.
  runsPlayed(){const s=this.settings;return s.runsPlayed??(Array.isArray(s.scores)?s.scores.length:0)}
  // 상점 '광고 보고 💎': 하루 AD_GEM_DAILY 번. 날짜가 바뀌면 다시 찬다.
  adGemsLeft(){const s=this.settings;return s.adGemDay===todayKey()?Math.max(0,AD_GEM_DAILY-(s.adGemCount|0)):AD_GEM_DAILY}
  grantAdGems(){const s=this.settings,d=todayKey();if(s.adGemDay!==d){s.adGemDay=d;s.adGemCount=0}s.adGemCount=(s.adGemCount|0)+1;s.gems=(+s.gems||0)+AD_GEM_REWARD;save(s);this.sound.coin()}
  // 출석 보상 2배: 오늘 출석했고 아직 한 번 더 받지 않았으면 받을 수 있는 양(💎), 아니면 0.
  attendBonus(){const s=this.settings,d=todayKey();return s.lastAttend===d&&s.attendDoubled!==d?attendReward(s.attendStreak):0}
  grantAttendBonus(){const n=this.attendBonus();if(!n)return 0;const s=this.settings;s.attendDoubled=todayKey();s.gems=(+s.gems||0)+n;save(s);this.sound.coin();return n}
  // 출석 팝업은 하루에 한 번만 스스로 뜬다(한 판도 안 해 본 첫 실행에는 띄우지 않는다).
  // 그 뒤에는 '오늘의 미션' 화면의 버튼으로 받는다.
  attendPopupDue(){return !this._autoStarting&&this.state==='ready'&&this.runsPlayed()>0&&this.settings.attendPopupDay!==todayKey()&&this.attendBonus()>0}
  markAttendPopupSeen(){this.settings.attendPopupDay=todayKey();save(this.settings)}
  showAdFallback(cb){const ov=this.adOverlay=this.add.container(0,0).setDepth(60);ov.add(this.add.rectangle(W/2,H/2,W,H,0x05060c,.96).setInteractive());ov.add(this.add.text(W/2,H/2-70,t('📺 광고'),{fontSize:'42px',fontStyle:'900',color:'#fff'}).setOrigin(.5));ov.add(this.add.text(W/2,H/2-16,t('광고 재생 중…'),{fontSize:'18px',color:'#bfe8ff'}).setOrigin(.5));let left=3;const c2=this.add.text(W/2,H/2+44,`${left}`,{fontSize:'28px',fontStyle:'900',color:'#ffe082'}).setOrigin(.5);ov.add(c2);this.adTimer=this.time.addEvent({delay:1000,repeat:3,callback:()=>{left--;c2.setText(left>0?`${left}`:'✓');if(left<=0){this.adTimer=null;this.adOverlay?.destroy();this.adOverlay=null;cb&&cb()}}})}
  doRevive(){this.revived=true;this.setHudVisible(true);this.baseHp=Math.max(1,Math.round(this.baseMax*0.5));for(const e of[...this.enemies]){e.bar?.destroy();e.barBg?.destroy();e.ring?.destroy();if(!this.reducedMotion)this.fx.emitParticleAt(e.x,e.y,6);e.destroy()}this.enemies=[];if(!this.reducedMotion)this.cameras.main.flash(320,120,255,180);this.sound.win?.();this.punch(1.06);this.banner(t('✨ 부활! WAVE 다시 시작'),'#59c2ff');this.toSpawn=0;this.wave--;this.startWave();this.lastFire=this.time.now;this.updateHud()}
  applyTheme(tier){const th=THEMES[Phaser.Math.Clamp(tier,0,THEMES.length-1)];if(!th)return;this.cameras.main.setBackgroundColor(th.sky);this.sky?.setFillStyle(th.sky);this.bandFill?.setFillStyle(th.sky);this.padFill?.setFillStyle(th.ground);this.groundBand?.setFillStyle(th.ground);this.groundEdge?.setFillStyle(th.edge)}
  persistSettings(){save({...this.settings,soundOn:this.sound.soundOn,vibrationOn:this.sound.vibrationOn})}
  // 타이틀용 말랑한 알약 버튼. 예전엔 회색 네모라 밋밋했다.
  // Graphics 로 둥근 사각형 + 아래 그림자 + 흰 테두리를 그리고, 입력은 투명 사각형이 받는다.
  settingButton(y,label,color,onClick,c=this.overlay,fs=19,h=46){
    const txt=this.add.text(W/2,y,label,{fontSize:fs+'px',fontStyle:'900',color:'#3a5570'}).setOrigin(.5);
    const w=Phaser.Math.Clamp(txt.width+56,300,460),x=W/2-w/2,r=h/2,g=this.add.graphics();
    g.fillStyle(0x5b7fa6,.20);g.fillRoundedRect(x,y-h/2+6,w,h,r);
    g.fillStyle(color,1);g.fillRoundedRect(x,y-h/2,w,h,r);
    g.lineStyle(3,0xffffff,.9);g.strokeRoundedRect(x,y-h/2,w,h,r);
    const hit=this.add.rectangle(W/2,y,w,h,0xffffff,.001).setInteractive();
    hit.on('pointerdown',e=>{this._uiTap=true;e.event?.stopPropagation?.();onClick()});
    c.add(g);c.add(t);c.add(hit);return t}
  // 소리·진동은 글자 버튼으로 두 줄을 먹었다. 작은 동그라미 토글로 줄여 화면을 비운다.
  toggleButton(x,y,onIcon,offIcon,isOn,onToggle){
    const c=this.add.circle(x,y,27,0xffffff,isOn()?.92:.45).setStrokeStyle(3,0x9ad0ff).setInteractive();
    const txt=this.add.text(x,y,isOn()?onIcon:offIcon,{fontSize:'22px'}).setOrigin(.5).setAlpha(isOn()?1:.5);
    c.on('pointerdown',e=>{this._uiTap=true;e.event?.stopPropagation?.();onToggle();
      txt.setText(isOn()?onIcon:offIcon).setAlpha(isOn()?1:.5);c.setFillStyle(0xffffff,isOn()?.92:.45)});
    this.overlay.add(c);this.overlay.add(txt);return c}
  dailyCheckIn(){const today=todayKey(),s=this.settings;if(s.lastAttend===today)return{reward:0,streak:s.attendStreak||1};const y=new Date(Date.now()-864e5).toLocaleDateString('sv-SE');s.attendStreak=(s.lastAttend===y?(s.attendStreak||0)+1:1);s.lastAttend=today;// 출석 보상은 💎로 준다. 예전엔 코인이라 다음 죽음에 전부 날아가 의미가 없었다.
    const reward=attendReward(s.attendStreak);s.gems=(+s.gems||0)+reward;save(s);this.updateHud?.();return{reward,streak:s.attendStreak}}
  settleRun(){
    if(this._settled)return this._settleResult;
    this._settled=true;
    // 지금까지 끝낸 판 수(전면광고의 '첫 3판 보호' 판단용). 이 값이 없던 기기는 저장된 기록 수
    // (최대 10개)에서 이어 센다 — 이미 여러 판 한 사람을 새 플레이어로 잘못 넣지 않기 위해서다.
    this.runEndedAt=Date.now();
    this.settings.runsPlayed=this.runsPlayed()+1;
    const final=this.score,isBest=final>this.bestScore;
    this.bestScore=Math.max(this.bestScore,final);this.bestWave=Math.max(this.bestWave,this.wave);
    const entry={score:final,wave:this.wave,date:todayKey()};
    this.settings.scores=Array.isArray(this.settings.scores)?this.settings.scores:[];
    this.settings.scores.push(entry);this.settings.scores.sort((a,b)=>b.score-a.score);this.settings.scores=this.settings.scores.slice(0,10);
    const rank=this.settings.scores.indexOf(entry)+1,ranked=rank>0&&rank<=10;
    const newly=[];this.settings.completed||={};
    const p=this.settings.dailyProgress;p.kills=(p.kills||0)+this.kills;p.bomb=(p.bomb||0)+this.bombsUsed;p.wave=Math.max(p.wave||0,this.wave);
    for(const m of MISSIONS){if((p[m.id]||0)>=m.target&&!this.settings.completed[m.id]){this.settings.completed[m.id]=todayKey();if(!this.settings.unlocked.includes(m.reward))this.settings.unlocked.push(m.reward);newly.push(LOOKS[m.reward].name)}}
    // 🪙과 무기 강화는 판과 함께 사라지고, 성과만큼 💎로 환산해 영구 지갑에 넣는다.
    // 영구 강화(settings.upgrades)와 해금한 무기·스킨은 그대로 둔다.
    const earned=this.coins,gems=gemPayout(this.wave,final);
    this.settings.gems=(+this.settings.gems||0)+gems;this.settings.weaponLevels={};
    Object.assign(this.settings,{bestScore:this.bestScore,bestWave:this.bestWave,soundOn:this.sound.soundOn,vibrationOn:this.sound.vibrationOn});
    save(this.settings);
    return this._settleResult={final,isBest,rank,ranked,newly,gems,earned}}
  // 예전엔 어두운 남색 카드에 6줄짜리 글자 벽이었다. 타이틀과 같은 파스텔 톤으로 맞추고,
  // 기록은 큰 글씨 / 보상 / 안내로 층을 나눠 읽히게 했다. 시무룩한 주인공도 올린다.
  applyUpgrades(){const perk=LOOKS[this.settings.selected]?.perk;this.boltDmg=4+this.upg.power*3+(perk==='power'?4:0);this.perkRate=perk==='rate';this.perkRate2=perk==='rate2';this.bombDmg=7+this.upg.bomb*3+(perk==='bomb'?4:0);this.bombR=118+this.upg.bomb*16+(perk==='bomb'?30:0);this.coinMult=1+this.upg.coin*0.25+(perk==='gold'?1:0);const newMax=100+this.upg.basehp*30+(perk==='hp'?40:0),add=newMax-this.baseMax;this.baseMax=newMax;if(add>0)this.baseHp+=add;this.updateHud()}
  // 전직 중에는 setJobLook()이 전용 텍스처 + clearTint()로 외형을 잡아둔다.
  // 그 상태에서 스킨을 고르면 투구/모자 위에 스킨 색이 덧씌워져 외형이 깨지므로, 선택만 저장하고 틴트는 다음 판부터 적용한다.
  update(_,delta){this.syncHud();let dt=Math.min(delta,50)/1000;if(this.time.now<(this._slowUntil||0))dt*=0.4;
    // hero always faces & aims at the nearest enemy (turret points at it), idle bob otherwise
    if(this.hero){const tgt=this.state==='playing'?this.nearestEnemy():null;if(tgt){this.hero.setFlipX(tgt.x<this.heroX);this.turret.setRotation(Phaser.Math.Angle.Between(this.heroX,BASE_LINE-22,tgt.x,tgt.y)+Math.PI/2)}else{this.hero.setFlipX(false);this.turret.setRotation(0)}this.hero.y=BASE_LINE-6+Math.sin(this.time.now/260)*1.5}
    if(this.auraOn){this.aura.setPosition(this.heroX,this.hero.y-24).setScale(1+Math.sin(this.time.now/120)*(this.auraBig?.18:.1)).setAlpha(.22+Math.abs(Math.sin(this.time.now/150))*.3);}
    if(this.wallTiles){this.wallTiles.tilePositionY-=6*dt;this.floorTiles.tilePositionX+=8*dt;if(this.padTiles)this.padTiles.tilePositionX=this.floorTiles.tilePositionX}
    if(this.state!=='playing'){this.warnText?.setVisible(false);return}
    if(this.streak>0&&this.time.now-this.streakAt>2400)this.streak=0;
    const baseFire=Math.max(70,520-this.upg.rate*70-(this.perkRate?85:0)-(this.perkRate2?190:0));for(const a of this.arsenal){const fm=Math.max(40,Math.round(baseFire*a.fireFactor*a.lvlFireMul*this.jobFireMul*(this.runFire||1)));if(this.time.now-a.lastFire>=fm){a.lastFire=this.time.now;this.fireWeapon(a)}}
    if(this.toSpawn>0&&this.time.now-this.lastSpawn>=this.spawnGap){this.lastSpawn=this.time.now;this.toSpawn--;this.spawnEnemy();
      // 동시 스폰 확률은 balance.js 가 정한다. 예전엔 WAVE 5 부터 3연속이 열려 초당 12마리가 쏟아졌다.
      if(this.toSpawn>0&&this.wave>=DOUBLE_FROM&&Phaser.Math.Between(1,100)<=DOUBLE_PCT){this.toSpawn--;this.spawnEnemy();if(this.toSpawn>0&&this.wave>=TRIPLE_FROM&&Phaser.Math.Between(1,100)<=TRIPLE_PCT){this.toSpawn--;this.spawnEnemy()}}}
    for(let i=this.bolts.length-1;i>=0;i--){const b=this.bolts[i];b.x+=b.vx*dt;b.y+=b.vy*dt;if(!this.reducedMotion&&((b._tc=(b._tc||0)+1)%2===0)){const tr=this.add.circle(b.x,b.y,(b.radius||4)*.8,b.fillColor,.4).setDepth(9);this.tweens.add({targets:tr,alpha:0,scale:.2,duration:130,onComplete:()=>tr.destroy()})}let dead=b.y<-30||b.x<-30||b.x>W+30;if(!dead){for(const e of this.enemies){if((!b.hits||!b.hits.has(e))&&Phaser.Math.Distance.Between(b.x,b.y,e.x,e.y)<=e.spec.r){this.hitEnemy(e,b.dmg,b.x,b.y);(b.hits||(b.hits=new Set())).add(e);if(--b.pierceLeft<=0){dead=true;if(b.explode||this.jobExplode)this.miniBlast(b.x,b.y,(b.miniR||72)*(this.jobExplodeBig?1.5:1))}break}}}if(dead){b.destroy();this.bolts.splice(i,1)}}
    let danger=0;for(let i=this.enemies.length-1;i>=0;i--){const e=this.enemies[i];if(!e.active){this.enemies.splice(i,1);continue}const near=e.y>RUSH_FROM;e.y+=e.speed*(near?RUSH_MUL:1)*(this.time.now<this.freezeUntil?0.32:1)*dt;const amp=e.spec.weave||0.5,per=e.spec.weavePer||500;e.x=Phaser.Math.Clamp(e.x+Math.sin(this.time.now/per+(e.seed||0))*amp,38,W-38);if(!e.boss)e.rotation+=(e.spin||0)*dt*0.35;e.setScale(e.baseScale*(1+Math.sin(this.time.now/180+(e.seed||0))*0.06));const prox=Phaser.Math.Clamp((e.y-(BASE_LINE-300))/300,0,1);if(prox>danger)danger=prox;if(e.bar){const dmgd=e.hp<e.maxHp||e.boss;e.bar.setVisible(dmgd);e.barBg.setVisible(dmgd);e.bar.x=e.x;e.bar.y=e.y-32;if(e.ring){e.ring.x=e.x;e.ring.y=e.y}e.bar.width=e.barW*Phaser.Math.Clamp(e.hp/e.maxHp,0,1);e.barBg.x=e.x;e.barBg.y=e.y-32}if(e.y>=BASE_LINE)this.baseHit(e)}
    if(this.state==='playing'&&this.toSpawn===0&&this.enemies.length===0){this.score+=100+this.wave*20;this.addCoin(12+this.wave*3)/* 보스가 줄어든 만큼 클리어 보상으로 코인 수급을 보전 */;this.sound.win();this.punch(1.05);this.betweenWaves()}
    const hpDng=1-Phaser.Math.Clamp(this.baseHp/this.baseMax,0,1),dng=Math.max(hpDng,danger*0.85);this.vignette.setAlpha(dng>.4?(dng-.4)/.6*.5:0);this.dangerLine.setAlpha(.25+danger*.6).setScale(1,1+danger*2.5).setFillStyle(0xff2b2b);if(this.comboGlow){const cg=this.streak>=10?(.22+.16*Math.abs(Math.sin(this.time.now/120))):0;this.comboGlow.setStrokeStyle(12,this.streak>=20?0xff5cc8:0xffb03a,cg)}if(danger>.78){this.warnText.setVisible(true).setAlpha(.5+Math.abs(Math.sin(this.time.now/110))*.5);if(this.time.now-this._lastWarn>700){this._lastWarn=this.time.now;this.sound.vibrate(30)}}else this.warnText.setVisible(false);
    this.updateActionHud();
    this.updateHud()}
}

Object.assign(GameScene.prototype, createScreenMethods({LOOKS,WEAPONS,MISSIONS,UPGRADES,RARITY,JOBS1,JOBS2,WEP_MAX,APP_VERSION,upgCost,wepUpCost,gemPayout,save,SAVE_KEY,AD_GEM_REWARD,AD_COIN_BOOST}));
Object.assign(GameScene.prototype, createHudMethods({W,H,BASE_LINE,MISSIONS,BAND,CANVAS_H,SLOT_RECTS,ITEM_MAX,itemUpCost,repairBuyCost}));
const __GAME=new Phaser.Game({type:Phaser.AUTO,parent:'game',width:W,height:CANVAS_H,backgroundColor:'#a9e8f3',disableVisibilityChange:true,render:{antialias:true,powerPreference:'low-power',batchSize:2048},fps:{target:60,min:30},scale:{mode:Phaser.Scale.FIT,autoCenter:Phaser.Scale.CENTER_BOTH},scene:GameScene});if(typeof window!=='undefined')window.__game=__GAME;
