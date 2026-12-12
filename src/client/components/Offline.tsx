import { formatMB, useOffline } from '../offline'

/** 設定画面の「オフラインで使う」: 音声のダウンロードと、アプリとしてのインストール */
export default function Offline({ randomVoice }: { randomVoice: boolean }) {
  const { state, download, installable, install, standalone } = useOffline(randomVoice)
  if (state.kind === 'unsupported' || state.kind === 'checking') return null

  const all = state.kind !== 'downloading' && state.saved === state.total
  const pct = state.kind === 'downloading' ? state.done / state.total : state.saved / state.total
  return (
    <section className="offline" aria-labelledby="offline-h">
      <h3 id="offline-h">オフラインで使う</h3>
      <p>音声をこの端末に保存しておくと、ネットにつながっていない会場でも使えます。{randomVoice ? '声をランダムにしているので、4人ぶんの声を保存します。' : ''}</p>
      <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)} aria-label="音声の保存">
        <i style={{ width: `${pct * 100}%` }} />
      </div>
      <p className="status" aria-live="polite">
        {state.kind === 'downloading'
          ? `ダウンロード中… ${state.done} / ${state.total}`
          : all
            ? '保存済み。オフラインでも使えます'
            : state.kind === 'error'
              ? `一部を保存できませんでした(${state.saved} / ${state.total})。ネットにつながっているときに、もう一度押してください`
              : state.saved
                ? `${state.saved} / ${state.total} を保存済み`
                : 'まだ保存していません'}
      </p>
      {!all && (
        <button className="dl" onClick={() => void download()} disabled={state.kind === 'downloading'}>
          {state.kind === 'downloading' ? 'ダウンロード中…' : `音声をダウンロード(${formatMB(state.bytes)})`}
        </button>
      )}
      {standalone ? (
        <p className="note">アプリとして開いています。</p>
      ) : installable ? (
        <button className="install" onClick={() => void install()}>ホーム画面にインストール</button>
      ) : (
        <p className="note">Chrome のメニュー(︙)の「ホーム画面に追加」から、アプリとしてインストールできます。</p>
      )}
    </section>
  )
}
