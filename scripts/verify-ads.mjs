// 광고 흐름 검사. src/ads.js 를 가짜 플러그인에 물려 돌린다.
//
// 광고 코드는 네이티브에서만 돌아서 웹 미리보기로는 한 줄도 확인할 수 없다. 그런데 틀리면 결과가
// 크다 — 화면이 멈추거나(부활 광고를 닫았을 때), 광고가 플레이 도중에 떠서 연타하던 손가락이 광고를
// 누른다(무효 트래픽으로 정지됐던 계정이다). 그래서 플러그인의 실제 동작을 흉내낸 가짜를 만들어 검사한다.
//
// 가짜는 @capacitor-community/admob v7.2.0 안드로이드 소스를 그대로 따른다:
//   · showRewardVideoAd() 는 보상을 받았을 때만 풀린다. 닫기만 하면 영원히 안 풀린다.
//   · showInterstitial() 은 광고가 뜨자마자 풀린다.
//   · hideBanner() 는 뷰를 GONE 으로 두고, 그 뒤 showBanner() 는 다시 보이게 하지 않으며 풀리지도 않는다.
// 플러그인을 올릴 때는 이 세 가지가 그대로인지 소스에서 다시 확인하고 가짜를 맞출 것.
import assert from 'node:assert/strict';
import { createAds, NO_ADS, INTER_EVERY, INTER_MIN_RUN_S, INTER_FREE_RUNS } from '../src/ads.js';
import { EVENTS, IDS, tick, fakeAdMob } from './fake-admob.mjs';


/** 약속이 지금 풀려 있는지. 풀려 있으면 그 값을, 아니면 PENDING 을 돌려준다. */
const PENDING = Symbol('pending');
const peek = async p => Promise.race([p, tick(5).then(() => PENDING)]);

async function setup(over = {}) {
  const f = fakeAdMob();
  Object.assign(f, over.fake || {});
  let clock = 1_000_000;
  const ads = createAds({ AdMob: f, events: EVENTS, ids: IDS, graceMs: 10, loadWaitMs: 60, lostAfterMs: 3000, now: () => clock, ...over.opts });
  await ads.init(); await tick();
  return { f, ads, advance: ms => { clock += ms; } };
}

const checks = [];
const check = (name, fn) => checks.push([name, fn]);

check('배너: 내렸다 올리면 resumeBanner 로 다시 보인다', async () => {
  const { f, ads } = await setup();
  await ads.showBanner(); await ads.hideBanner(); await ads.showBanner();
  await ads.hideBanner(); await ads.showBanner();
  assert.deepEqual(f.log.filter(x => /Banner/.test(x)), ['showBanner', 'hideBanner', 'resumeBanner', 'hideBanner', 'resumeBanner']);
  assert.equal(f.bannerVisible, true, '다시 올린 배너가 안 보인다');
});

check('배너: 만드는 도중에 내렸다 올려도 showBanner 를 두 번 부르지 않는다', async () => {
  const { f, ads } = await setup();
  ads.showBanner(); ads.hideBanner(); ads.showBanner();   // 하나도 기다리지 않고 연달아
  await tick();
  assert.equal(f.log.filter(x => x === 'showBanner').length, 1);
  assert.equal(f.bannerVisible, true);
});

check('리워드: 시작할 때 미리 받아 두고, 본 뒤에 다음 것을 또 받는다', async () => {
  const { f, ads } = await setup();
  assert.equal(f.rewardLoaded, true, '초기화 뒤에 미리 받지 않았다');
  const p = ads.showRewarded(); await tick();
  f.userEarnsReward(); f.userClosesReward();
  assert.equal(await p, 'rewarded');
  await tick();
  assert.equal(f.rewardLoaded, true, '본 뒤에 다음 광고를 받지 않았다');
});

check('리워드: 보상을 받아도 광고가 닫히기 전에는 풀리지 않는다', async () => {
  const { f, ads } = await setup();
  const p = ads.showRewarded(); await tick();
  f.userEarnsReward();
  assert.equal(await peek(p), PENDING, '광고가 아직 떠 있는데 보상 처리로 넘어갔다');
  f.userClosesReward();
  assert.equal(await p, 'rewarded');
});

check('리워드: 중간에 닫으면 closed 로 풀린다 (예전에는 영원히 안 풀렸다)', async () => {
  const { f, ads } = await setup();
  const p = ads.showRewarded(); await tick();
  f.userClosesReward();
  assert.equal(await Promise.race([p, tick(500).then(() => 'HANG')]), 'closed');
  assert.equal(f.listenerCount(), 0, '리스너가 남았다');
});

check('리워드: 닫힘 신호가 보상 신호보다 먼저 와도 보상으로 친다', async () => {
  const { f, ads } = await setup();
  const p = ads.showRewarded(); await tick();
  f.userClosesReward(); f.userEarnsReward();
  assert.equal(await p, 'rewarded');
});

check('리워드: 광고가 없으면 unavailable', async () => {
  const { ads } = await setup({ fake: { fill: false } });
  assert.equal(await ads.showRewarded(), 'unavailable');
});

check('리워드: 받는 데 너무 오래 걸리면 기다리다 포기한다', async () => {
  const { ads } = await setup({ fake: { loadForever: true } });
  assert.equal(await Promise.race([ads.showRewarded(), tick(1000).then(() => 'HANG')]), 'unavailable');
});

check('리워드: 진행 중에 또 부르면 busy — 광고를 두 번 띄우지 않는다', async () => {
  const { f, ads } = await setup();
  const p = ads.showRewarded(); await tick();
  assert.equal(await ads.showRewarded(), 'busy');
  f.userClosesReward(); await p;
  assert.equal(f.log.filter(x => x === 'showReward').length, 1);
});

check('리워드: 닫힘 신호를 놓쳐도 게임이 터치를 받으면 풀린다', async () => {
  const { ads, advance } = await setup();
  const p = ads.showRewarded(); await tick();
  ads.touch();                                    // 띄운 직후의 터치(광고가 올라오는 중) — 무시해야 한다
  assert.equal(await peek(p), PENDING, '광고가 올라오는 중의 터치로 끝내 버렸다');
  advance(3500); ads.touch();
  assert.equal(await p, 'closed');
});

check('리워드: 초기화가 끝나기 전에 눌러도 초기화를 기다린다', async () => {
  const f = fakeAdMob();
  f.initialize = async () => { await tick(20); };
  const ads = createAds({ AdMob: f, events: EVENTS, ids: IDS, graceMs: 10, loadWaitMs: 200 });
  ads.init();
  const p = ads.showRewarded(); await tick(40);
  f.userEarnsReward(); f.userClosesReward();
  assert.equal(await p, 'rewarded');
});

check('전면: 광고가 닫힌 뒤에야 풀린다 (예전에는 새 판 도중에 떴다)', async () => {
  const { f, ads } = await setup();
  const ctx = { runSeconds: 120, runsPlayed: 10 };
  for (let i = 1; i < INTER_EVERY; i++) assert.equal(ads.interstitialDue(ctx), false);
  await tick();
  assert.equal(f.interLoaded, true, '차례 한 판 전에 미리 받지 않았다');
  assert.equal(ads.interstitialDue(ctx), true);
  const p = ads.showInterstitial(); await tick();
  assert.equal(f.interOnScreen, true);
  assert.equal(await peek(p), PENDING, '광고가 떠 있는데 다음 화면으로 넘어갔다');
  f.userClosesInterstitial();
  assert.equal(await p, true);
  assert.equal(f.listenerCount(), 0, '리스너가 남았다');
});

check(`전면: 설치 후 첫 ${INTER_FREE_RUNS}판은 세지도 않는다`, async () => {
  const { f, ads } = await setup();
  for (let run = 1; run <= INTER_FREE_RUNS; run++)
    for (let i = 0; i < 5; i++) assert.equal(ads.interstitialDue({ runSeconds: 300, runsPlayed: run }), false);
  await tick();
  assert.equal(f.log.includes('prepareInter'), false, '보호 기간에 광고를 받았다');
});

check(`전면: ${INTER_MIN_RUN_S}초 안에 끝난 판 뒤에는 미루고, 다음 긴 판 뒤에 띄운다`, async () => {
  const { ads } = await setup();
  const long = { runSeconds: 120, runsPlayed: 10 }, short = { runSeconds: 20, runsPlayed: 10 };
  for (let i = 1; i < INTER_EVERY; i++) ads.interstitialDue(long);
  await tick();
  assert.equal(ads.interstitialDue(short), false);
  assert.equal(ads.interstitialDue(short), false);
  assert.equal(ads.interstitialDue(long), true);
});

check('전면: 리워드를 본 사람은 처음부터 다시 센다', async () => {
  const { f, ads } = await setup();
  const ctx = { runSeconds: 120, runsPlayed: 10 };
  for (let i = 1; i < INTER_EVERY; i++) ads.interstitialDue(ctx);
  const p = ads.showRewarded(); await tick();
  f.userEarnsReward(); f.userClosesReward(); await p;
  for (let i = 1; i < INTER_EVERY; i++) assert.equal(ads.interstitialDue(ctx), false);
  assert.equal(ads.interstitialDue(ctx), true);
});

check('전면: 준비가 안 됐으면 기다리게 하지 않고 건너뛴다', async () => {
  const { f, ads } = await setup({ fake: { fill: false } });
  const ctx = { runSeconds: 120, runsPlayed: 10 };
  for (let i = 0; i < INTER_EVERY + 2; i++) assert.equal(ads.interstitialDue(ctx), false);
  assert.equal(await ads.showInterstitial(), false);
  assert.equal(f.log.includes('showInter'), false);
});

check('광고를 끈 빌드: 아무것도 띄우지 않고 리워드는 unavailable', async () => {
  assert.equal(await NO_ADS.init(), false);
  assert.equal(await NO_ADS.showRewarded(), 'unavailable');
  assert.equal(NO_ADS.interstitialDue({ runSeconds: 999, runsPlayed: 99 }), false);
  assert.equal(await NO_ADS.showInterstitial(), false);
});

// 검사마다 제한 시간을 건다. 이 검사들이 잡으려는 고장이 바로 '약속이 영영 안 풀리는 것' 이라,
// 제한이 없으면 고장 났을 때 스크립트가 어느 검사인지도 말하지 못하고 조용히 죽는다.
const within = (p, ms) => {
  let t;
  const late = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${ms / 1000}초 안에 끝나지 않았다 — 약속이 풀리지 않는다`)), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(t));
};
let failed = 0;
for (const [name, fn] of checks) {
  try { await within(fn(), 3000); }
  catch (e) { failed++; console.error(`FAIL: ${name}\n  ${String(e.message).split('\n').join('\n  ')}`); }
}
if (failed) { console.error(`\n${failed}/${checks.length} 실패`); process.exit(1); }
console.log(`PASS: 광고 흐름 ${checks.length}개 — 배너 다시 보임 · 리워드 닫힘/보상/없음/놓친 신호 · 전면은 닫힌 뒤 진행 · 보호·미룸·재시작 규칙`);
process.exit(0);
