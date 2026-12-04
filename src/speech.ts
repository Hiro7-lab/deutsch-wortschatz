// ドイツ語の読み上げ（ブラウザの SpeechSynthesis を使う）。再生ボタンと、設定がオンのときの自動読み上げ
import { getPrefs } from './prefs';
import { button, showMessage } from './ui';

const synth: SpeechSynthesis | undefined = window.speechSynthesis;

export const speechSupported = () => synth !== undefined;

const language = (voice: SpeechSynthesisVoice) => voice.lang.replace('_', '-').toLowerCase();

const allVoices = () => synth?.getVoices() ?? [];
// 最初のタップまでに声の一覧が届くように、起動時に一度たずねておく
allVoices();

/** ドイツ語の声。de-DE を先に並べる */
export function germanVoices(): SpeechSynthesisVoice[] {
  return allVoices()
    .filter((v) => /^de(-|$)/.test(language(v)))
    .sort((a, b) => Number(language(b) === 'de-de') - Number(language(a) === 'de-de') || a.name.localeCompare(b.name));
}

export const voicesLoaded = () => allVoices().length > 0;

/** 声の一覧は後から読み込まれることがあるので、届いたら知らせる */
export function watchVoices(onChange: () => void): () => void {
  if (!synth) return () => {};
  let count = allVoices().length;
  const check = () => {
    if (allVoices().length !== count) {
      count = allVoices().length;
      onChange();
    }
  };
  synth.addEventListener?.('voiceschanged', check);
  // voiceschanged が来ないブラウザもあるので、しばらく確かめる
  let tries = 0;
  const timer = window.setInterval(() => {
    check();
    if (++tries >= 20) window.clearInterval(timer);
  }, 250);
  const stop = () => {
    window.clearInterval(timer);
    synth.removeEventListener?.('voiceschanged', check);
  };
  return stop;
}

/** 選んだ声。選んでいなければ、de-DE の標準的な声を選ぶ */
export function currentVoice(): SpeechSynthesisVoice | null {
  const voices = germanVoices();
  const saved = voices.find((v) => v.voiceURI === getPrefs().voice);
  if (saved) return saved;
  const german = voices.filter((v) => language(v) === 'de-de');
  // iPhoneには機械的な響きの声（eloquence など）もあるので、後回しにする
  const natural = german.filter((v) => !/eloquence|speech\.synthesis/i.test(v.voiceURI));
  return natural.find((v) => v.name.startsWith('Anna')) ?? natural.find((v) => v.default) ?? natural[0] ?? german[0] ?? voices[0] ?? null;
}

export const NO_GERMAN_VOICE = 'この端末にドイツ語の声が見つからないため、読み上げません。';

// 再生中に破棄されないように、参照を持っておく
let speaking: SpeechSynthesisUtterance | null = null;

const NOT_STARTED = '読み上げが始まりません。アプリを完全に閉じて開き直してから、もう一度試してください。';

/**
 * 読み上げる。長い文章も1回で渡す（文ごとに分けて続けて渡すと、iPhoneで声が出なかった）。
 * onStatus には、画面に出す再生の状況を渡す（終わったら空文字）
 */
export function speak(text: string, onStatus: (status: string) => void = () => {}): void {
  if (!synth) return showMessage('このブラウザは読み上げに対応していません。');
  if (!voicesLoaded()) return showMessage('声を読み込んでいます。少し待ってから、もう一度タップしてください。');
  const voice = currentVoice();
  if (!voice) return showMessage(NO_GERMAN_VOICE);
  play(synth, voice, text, onStatus, (error) => showMessage(`読み上げできませんでした（${error}）。`));
}

/** 画面を開いたときの自動読み上げ。操作の結果ではないので、できなくてもお知らせは出さない */
export function speakAuto(text: string): void {
  if (!synth || !getPrefs().autoSpeak) return;
  const voice = currentVoice();
  if (voice) play(synth, voice, text, () => {}, (error) => console.warn('自動の読み上げに失敗', error));
}

/**
 * iPhone（WebKit）は、タップの処理の中で一度 speak を呼ぶまで、それ以外の speak を黙って無視する。
 * 単語の画面はタップの後で描くので、最初のタップのときに無音で一度呼んでおく
 */
export function unlockSpeechOnTap(): void {
  if (!synth) return;
  const unlock = () => {
    if (!getPrefs().autoSpeak) return;
    document.removeEventListener('click', unlock);
    // タップした再生ボタンなどがすでに読み上げていれば、それで足りる
    if (synth.speaking || synth.pending) return;
    const silent = new SpeechSynthesisUtterance(' ');
    silent.volume = 0;
    synth.speak(silent);
  };
  document.addEventListener('click', unlock);
}

function play(
  synth: SpeechSynthesis,
  voice: SpeechSynthesisVoice,
  text: string,
  onStatus: (status: string) => void,
  onFail: (error: string) => void,
): void {
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang.replace('_', '-');
  utterance.rate = getPrefs().rate;
  // エラーも出ずに声が出ない場合に、気付けるようにする
  const timer = window.setTimeout(() => onStatus(NOT_STARTED), 5000);
  const report = (status: string) => {
    window.clearTimeout(timer);
    onStatus(status);
  };
  utterance.onstart = () => report('読み上げ中…');
  utterance.onend = () => report('');
  utterance.onerror = (event) => {
    report('');
    if (event.error !== 'interrupted' && event.error !== 'canceled') onFail(event.error);
  };
  speaking = utterance;
  synth.speak(speaking);
}

export const stopSpeech = () => synth?.cancel();

/** 再生ボタン */
export function playButton(text: string, label = '▶'): HTMLButtonElement {
  return button(label, () => speak(text), { class: 'play', 'aria-label': `「${text}」を読み上げる` });
}
