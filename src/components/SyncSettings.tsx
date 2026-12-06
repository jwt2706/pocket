import { useEffect, useRef, useState } from 'react'
import type { SyncManager } from '../utils/useSyncManager'

type SyncController = SyncManager

export default function SyncSettings({ sync }: { sync: SyncController }) {
  const [invitation, setInvitation] = useState('')
  const [invitationInput, setInvitationInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [scanning, setScanning] = useState(false)
  const qrRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (!invitation || !qrRef.current) return
    let active = true
    void import('@zxing/browser')
      .then(({ BrowserQRCodeSvgWriter }) => {
        if (!active || !qrRef.current) return
        const qr = new BrowserQRCodeSvgWriter().write(invitation, 256, 256)
        qr.setAttribute('role', 'img')
        qr.setAttribute('aria-label', 'Pocket device pairing QR code')
        qrRef.current.replaceChildren(qr)
      })
      .catch((qrError: unknown) => {
        if (active) setError(qrError instanceof Error ? qrError.message : 'Unable to create the pairing QR code.')
      })
    return () => {
      active = false
    }
  }, [invitation])

  useEffect(() => {
    if (!scanning || !videoRef.current) return
    let active = true
    let controls: { stop: () => void } | undefined
    void import('@zxing/browser')
      .then(({ BrowserQRCodeReader }) => {
        if (!active || !videoRef.current) return
        const reader = new BrowserQRCodeReader()
        return reader
          .decodeFromVideoDevice(undefined, videoRef.current, (result, _decodeError, scannerControls) => {
            controls = scannerControls
            if (!active || !result) return
            setInvitationInput(result.getText())
            setScanning(false)
            scannerControls.stop()
          })
          .then((scannerControls) => {
            controls = scannerControls
            if (!active) scannerControls.stop()
          })
      })
      .catch((scanError: unknown) => {
        if (!active) return
        setError(scanError instanceof Error ? scanError.message : 'Unable to start the QR scanner.')
        setScanning(false)
      })

    return () => {
      active = false
      controls?.stop()
    }
  }, [scanning])

  async function createInvitation() {
    setError('')
    setBusy(true)
    try {
      if (sync.state?.peerDeviceId && !window.confirm('Replace the existing device pairing?')) return
      setInvitation(await sync.createInvitation())
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Unable to create a pairing code.')
    } finally {
      setBusy(false)
    }
  }

  async function pairDevice() {
    setError('')
    setBusy(true)
    try {
      if (sync.state?.peerDeviceId && !window.confirm('Replace the existing device pairing?')) return
      await sync.pairWithInvitation(invitationInput.trim())
      setInvitation('')
      setInvitationInput('')
    } catch (pairError) {
      setError(pairError instanceof Error ? pairError.message : 'Unable to pair with this device.')
    } finally {
      setBusy(false)
    }
  }

  async function syncNow() {
    setError('')
    setBusy(true)
    try {
      await sync.syncNow()
    } catch (syncError) {
      setError(syncError instanceof Error ? syncError.message : 'Unable to sync.')
    } finally {
      setBusy(false)
    }
  }

  async function forgetPair() {
    if (!window.confirm('Remove this device pairing? Your local items will not be deleted.')) return
    setError('')
    setBusy(true)
    try {
      await sync.forgetPair()
      setInvitation('')
    } catch (forgetError) {
      setError(forgetError instanceof Error ? forgetError.message : 'Unable to remove the pairing.')
    } finally {
      setBusy(false)
    }
  }

  const paired = !!sync.state?.peerDeviceId && !!sync.state.peerAddress && !!sync.state.pairSecret

  return (
    <section className="settings-section sync-settings" aria-labelledby="sync-heading">
      <h2 id="sync-heading">Device Sync</h2>
      <p className="setting-description">
        Sync Pocket items directly over Tailscale. Both apps must be open and connected to the same tailnet.
      </p>
      {!sync.state ? (
        <p className="sync-status" role="status">Preparing device sync…</p>
      ) : (
        <>
          <p className="sync-device">This device: {sync.state.deviceName}</p>
          {paired ? (
            <div className="sync-peer">
              <p>
                Paired with <strong>{sync.state.peerName}</strong> at <code>{sync.state.peerAddress}</code>
              </p>
              {sync.state.lastSyncAt && (
                <p className="sync-status">Last synced {new Date(sync.state.lastSyncAt).toLocaleString()}</p>
              )}
              <div className="sync-actions">
                <button type="button" className="save-settings" disabled={busy || sync.busy} onClick={() => void syncNow()}>
                  {busy || sync.busy ? 'Syncing…' : 'Sync now'}
                </button>
                <button type="button" className="quiet" disabled={busy || sync.busy} onClick={() => void forgetPair()}>
                  Forget device
                </button>
              </div>
            </div>
          ) : (
            <div className="sync-pairing">
              <button
                type="button"
                className="save-settings"
                disabled={!sync.listenerReady || busy || sync.busy}
                onClick={() => void createInvitation()}
              >
                {busy ? 'Preparing…' : 'Create pairing QR'}
              </button>
              {invitation && (
                <div className="sync-qr" ref={qrRef} aria-label="Pairing QR code" />
              )}
              <p className="sync-status">
                Show this QR code on the device that will receive the sync, then scan it from the other device.
              </p>
              <div className="sync-scan">
                <button
                  type="button"
                  className="quiet"
                  disabled={busy}
                  onClick={() => {
                    setError('')
                    setScanning((value) => !value)
                  }}
                >
                  {scanning ? 'Stop camera' : 'Scan pairing QR'}
                </button>
                {scanning && <video ref={videoRef} className="sync-camera" muted playsInline />}
              </div>
              <label className="sync-code-label" htmlFor="sync-invitation">
                Or paste an invitation
              </label>
              <textarea
                id="sync-invitation"
                className="sync-invitation-input"
                value={invitationInput}
                onChange={(event) => setInvitationInput(event.target.value)}
                rows={3}
                spellCheck={false}
              />
              <button
                type="button"
                className="quiet"
                disabled={!invitationInput.trim() || busy || sync.busy}
                onClick={() => void pairDevice()}
              >
                Pair with device
              </button>
            </div>
          )}
        </>
      )}
      <p className="sync-status" role="status">{error || sync.status}</p>
      {!sync.listenerReady && sync.state && (
        <p className="sync-status">The native sync transport is unavailable. Restart Pocket and try again.</p>
      )}
    </section>
  )
}
