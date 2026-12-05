"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowLeft, Check } from "lucide-react"
import { Ripples } from "@/components/Ripples"
import { ProgressRing } from "@/components/ProgressRing"

type Progress = {
  name: string
  done: number
  total: number
  mode?: "disk" | "memory"
  error?: string
}

type ReceivedFile = { name: string; data: string }

type ReceiverProgressProps = {
  /** The file arriving right now, or null between files. */
  progress: Progress | null
  /** Files that have fully arrived. */
  files: ReceivedFile[]
  onSave: (file: ReceivedFile) => void
  onClose: () => void
  linkWarning?: string | null
}

const MB = 1024 * 1024
/** More than this many files and the list moves into a scroll box. */
const LIST_BOX_FROM = 2

/** One line, always: a long name is cut in the middle so the extension (.pdf) stays visible. Display only. */
function FileName({ name, className }: { name: string; className?: string }) {
  const dot = name.lastIndexOf(".")
  const hasExt = dot > 0 && name.length - dot <= 8
  const base = hasExt ? name.slice(0, dot) : name
  const ext = hasExt ? name.slice(dot) : ""
  return (
    <span className={`flex min-w-0 ${className ?? ""}`} title={name}>
      <span className="truncate">{base}</span>
      {ext && <span className="shrink-0">{ext}</span>}
    </span>
  )
}

function formatSpeed(bytesPerSec: number) {
  return bytesPerSec >= MB ? `${(bytesPerSec / MB).toFixed(1)} MB/s` : `${Math.max(1, Math.round(bytesPerSec / 1024))} KB/s`
}

function formatLeft(seconds: number) {
  if (seconds < 60) {
    const s = Math.max(1, Math.round(seconds))
    return `about ${s} ${s === 1 ? "second" : "seconds"} left`
  }
  if (seconds < 3600) {
    const m = Math.round(seconds / 60)
    return `about ${m} ${m === 1 ? "minute" : "minutes"} left`
  }
  const h = Math.round(seconds / 3600)
  return `about ${h} ${h === 1 ? "hour" : "hours"} left`
}

/** Smoothed speed and time left, derived from progress updates (display only). */
function useSpeed(name: string | undefined, done: number | undefined) {
  const last = useRef<{ name: string; done: number; t: number; ema: number | null } | null>(null)
  const [speed, setSpeed] = useState<number | null>(null)

  useEffect(() => {
    if (name === undefined || done === undefined) {
      last.current = null
      setSpeed(null)
      return
    }
    const now = performance.now()
    const prev = last.current
    if (!prev || prev.name !== name || done < prev.done) {
      last.current = { name, done, t: now, ema: null }
      setSpeed(null)
      return
    }
    const dt = (now - prev.t) / 1000
    if (dt < 0.25) return // too soon for a stable reading
    const instant = (done - prev.done) / dt
    const ema = prev.ema === null ? instant : prev.ema * 0.7 + instant * 0.3
    last.current = { name, done, t: now, ema }
    setSpeed(ema)
  }, [name, done])

  return speed
}

const savePill =
  "inline-flex h-10 shrink-0 items-center justify-center rounded-pill border-2 border-ripple-teal px-5 text-sm font-bold text-ripple-ink transition-colors hover:bg-ripple-mint-deep/60"

/** Receiver screen once connected: progress ring for the incoming file, and the files already picked up. */
export function ReceiverProgress({ progress, files, onSave, onClose, linkWarning }: ReceiverProgressProps) {
  const speed = useSpeed(progress?.name, progress?.done)
  const active = progress !== null && !progress.error
  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0
  const left = progress && speed && speed > 0 ? (progress.total - progress.done) / speed : null

  const heading = active ? "Picking up" : progress?.error ? "That file didn't arrive" : files.length > 0 ? "Picked up" : "Ready for files"

  return (
    <section
      aria-labelledby="progress-heading"
      className="ripple-scope relative mx-auto flex min-h-[640px] w-full max-w-md flex-col overflow-hidden rounded-panel bg-ripple-mint px-6 pb-8 pt-6 font-body text-ripple-ink"
    >
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close connection"
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill py-2.5 text-sm font-bold underline-offset-4 hover:underline"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" /> <span>Close<span className="hidden min-[360px]:inline"> connection</span></span>
        </button>
        <span role="status" className="rounded-pill bg-ripple-teal px-4 py-1.5 text-sm font-bold text-white">
          Connected
        </span>
      </div>

      <h2 id="progress-heading" className="mt-8 font-display text-[1.65rem] font-extrabold leading-tight sm:text-3xl">
        {heading}
      </h2>

      {linkWarning && (
        <p role="alert" className="mt-4 rounded-field border border-ripple-ink/30 bg-ripple-mint-soft px-4 py-3 text-sm font-semibold">
          {linkWarning}
        </p>
      )}

      <div className="mx-auto mt-6 w-[58%] [container-type:inline-size]">
        {active ? (
          <ProgressRing value={pct}>
            <span aria-hidden="true" className="font-display text-[19cqw] font-extrabold">
              {pct}%
            </span>
          </ProgressRing>
        ) : (
          progress?.error ? (
          <Ripples state="closed" showDot={false} className="scale-[0.8]">
            <span />
          </Ripples>
        ) : (
          <Ripples state="connected" showDot={false} className="scale-[0.8]">
            <Check className="h-1/2 w-1/2" strokeWidth={3} aria-hidden="true" />
          </Ripples>
        )
        )}
      </div>

      {progress?.error && (
        <p role="alert" className="mt-6 rounded-field border border-ripple-ink/30 bg-ripple-mint-soft px-4 py-3 text-sm font-semibold">
          {progress.name}: {progress.error}
        </p>
      )}

      {active && progress && (
        <div className="mt-6">
          <div className="flex items-baseline justify-between gap-3">
            <FileName name={progress.name} className="font-bold" />
            <p className="shrink-0 font-bold">{pct}%</p>
          </div>
          <div
            role="progressbar"
            aria-label={`Receiving ${progress.name}`}
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-2 h-3 w-full overflow-hidden rounded-pill bg-ripple-mint-deep"
          >
            <div className="h-full rounded-pill bg-ripple-teal transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-2 text-sm">{speed && left !== null ? `${formatSpeed(speed)}, ${formatLeft(left)}` : "Starting…"}</p>
          {progress.mode === "memory" && progress.total > 500 * MB && (
            <p className="mt-2 text-sm">
              This browser keeps incoming files in memory, so a file this large may fail. A recent Chrome or Edge handles big files best.
            </p>
          )}
        </div>
      )}

      {files.length > 0 && (
        <div className="mt-6">
          {files.length > LIST_BOX_FROM && (
            <h3 className="mb-2 text-sm font-bold">Picked up ({files.length})</h3>
          )}
          {/* Newest first. From 3 files on, the list lives in its own scroll box (about 4 rows tall, shorter on short screens). */}
          <ul
            {...(files.length > LIST_BOX_FROM
              ? { tabIndex: 0, role: "region", "aria-label": `Picked up files, ${files.length} in total, newest first` }
              : {})}
            className={
              files.length > LIST_BOX_FROM
                ? "max-h-[min(17rem,38vh)] space-y-3 overflow-y-auto overscroll-contain rounded-field border-2 border-ripple-mint-deep p-3 [scrollbar-color:var(--color-ripple-teal)_transparent] [scrollbar-width:thin]"
                : "space-y-3"
            }
          >
            {files
              .map((file, i) => ({ file, i }))
              .reverse()
              .map(({ file, i }) => (
                <li key={`${file.name}-${i}`} className="flex items-center justify-between gap-3">
                  <p className="min-w-0 flex-1">
                    <FileName name={file.name} className="font-semibold" />
                    <span className="block text-sm font-bold">Picked up</span>
                  </p>
                  <button type="button" onClick={() => onSave(file)} aria-label={`Save ${file.name}`} className={savePill}>
                    Save
                  </button>
                </li>
              ))}
          </ul>
        </div>
      )}

      <p className="mt-auto pt-10 text-base">Keep this page open until every file arrives.</p>
    </section>
  )
}
