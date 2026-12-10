"use client";

import { useState, useEffect, useCallback, useRef, useReducer } from "react";
import { useEmoteProcessor } from "@/hooks/useEmoteProcessor";
import UploadPanel from "./UploadPanel";
import AdjustView, { type AdjustDecision, type BackgroundChoice } from "./AdjustView";
import BrushEditor from "./BrushEditor";
import SettingsPanel, { type EditorTool } from "./SettingsPanel";
import PreviewArea from "./PreviewArea";
import ExportPanel from "./ExportPanel";
import SetBuilder from "./SetBuilder";
import SetExportPanel from "./SetExportPanel";
import { initialSetItems, reviveSetItems, SET_MAX_ENABLED, SET_MAX_ENABLED_LOW_MEMORY, type EmoteSetItem } from "@/lib/set/emote-set";
import MobileDock from "./MobileDock";
import StepNav from "./StepNav";
import VideoFaceExtractor from "./VideoFaceExtractor";
import type { DecodedVideo } from "@/lib/video/decoder";
import TrialBadge from "./TrialBadge";
import ReauthBanner from "./ReauthBanner";
import FollowGateModal from "./FollowGateModal";
import AccessStatusPanel from "./AccessStatusPanel";
import { useAccess } from "./providers/AccessProvider";
import type { DownloadGate } from "@/lib/download/profiles";
import { requestDownloadPermission } from "@/lib/download/client";
import FeatureLockHint, { canShowFeatureLockHint } from "./FeatureLockHint";
import { EmoteConfig, ExportMode, BgRemovalQuality } from "@/types/emote";
import { ANIMATION_LIST } from "@/lib/animations/catalog";
import { canEnterStep, type StudioStep, stepAfterSelect } from "@/lib/ui/steps";
import { adjustTarget, sourceReducer, type SourceState } from "@/lib/ui/source-state";
import { outputCondition } from "@/lib/ui/save-state";
import { validateGifFile } from "@/lib/gif/validate";
import { createSelectionSequence } from "@/lib/ui/save-flow";
import type { UploadKind } from "@/lib/upload/accept";
import { chipBtn, chipBtnActive, primaryBtn, secondaryBtn, textBtn } from "@/components/ui/classes";
import { isPreviewLocked } from "@/lib/canvas/watermark";
import { STASH_VERSION, setStashCollector, takeWorkStash, type StashedFile, type WorkStash } from "@/lib/ui/work-stash";
import { TWITCH_CHANNEL } from "./SiteGate";

function SpinnerIcon() {
  return (
    <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" className="opacity-25" />
      <path fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" className="opacity-75" />
    </svg>
  );
}

type Notice = { kind: "info" | "warn" | "error"; text: string };

const scrollTop = () => {
  if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
};

const EMPTY: SourceState<File> = { confirmed: null, candidate: null };

const stashFile = (f: File): StashedFile => ({ blob: f, name: f.name, type: f.type });
const reviveFile = (f: StashedFile): File => new File([f.blob], f.name, { type: f.type });
const canvasToPng = (c: HTMLCanvasElement): Promise<Blob | null> => new Promise((resolve) => c.toBlob((b) => resolve(b), "image/png"));
const TOOLS: readonly EditorTool[] = ["animation", "text", "decor", "more"];

/**
 * Studio shell (09 §実装構造): the one persistent parent that owns source /
 * config / variants / processing / access. Steps and tabs only change what is
 * shown; nothing that holds state is unmounted when the user moves around.
 *
 * Sources (12 §3): a picked file is a *candidate* until 「この範囲で使う」/
 * 「調整せず使う」/ trim confirm adopts it; the editor, its name and outputs
 * stay on the *confirmed* source until then, and cancelling restores them.
 */
export default function EmoteGenerator({ registerBrandHandler }: { registerBrandHandler?: (fn: () => void) => void }) {
  const { access, ensureFollowerFresh } = useAccess();
  // docs/14 §A: in the preview tier everything can be tried; samples carry a
  // mark and nothing can be saved until the unlock.
  const previewLocked = isPreviewLocked(access);
  const [exportMode, setExportMode] = useState<ExportMode>("twitch");
  const [subFile, setSubFile] = useState<File | null>(null);
  const [subCanvas, setSubCanvas] = useState<HTMLCanvasElement | null>(null);

  const {
    sourceFile,
    setSourceFile,
    restoreSource,
    bgRemovedCanvas,
    config,
    updateConfig,
    stage,
    progress,
    variants,
    skipBgRemoval,
    setSkipBgRemoval,
    bgRemovalQuality,
    setBgRemovalQuality,
    cancelBgRemoval,
    retryBgRemoval,
    useOriginalImage,
    bgRemovedBlob,
    originalBlob,
    handleBrushConfirm,
    handleBrushSkip,
    fileToCanvas,
    errorMessage,
    bgRemovalFailed,
    bgMaskVerdict,
    requestedGen,
    outputGen,
    failedGen,
    retryRender,
    isGifSource,
    gifFrameCount,
    gifNotice,
    isVideoSource,
    videoFrameCount,
    ingestVideoSource,
  } = useEmoteProcessor(exportMode, subCanvas, { watermark: previewLocked });

  // ---- studio flow state ----
  const [step, setStep] = useState<StudioStep>(1);
  const [tool, setTool] = useState<EditorTool>("animation");
  const [source, dispatchSource] = useReducer(sourceReducer<File>, EMPTY);
  const confirmed = source.confirmed;
  const candidate = source.candidate;
  const [background, setBackground] = useState<BackgroundChoice>("remove");
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showNotice = useCallback((text: string, kind: Notice["kind"] = "info", ms = 5000) => {
    setNotice({ kind, text });
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), ms);
  }, []);

  const hasSource = !!confirmed && !!sourceFile;
  const sourceKind = confirmed?.kind ?? null;
  const sourceName = confirmed?.name ?? "";
  const pendingCandidate = !!candidate;
  const stepContext = { hasSource, sourceKind, pendingCandidate };

  const goToStep = useCallback(
    (next: StudioStep) => {
      const a = canEnterStep(next, { hasSource, sourceKind, pendingCandidate });
      if (!a.ok) {
        showNotice(a.reason, "warn");
        return;
      }
      setStep(next);
      scrollTop();
    },
    [hasSource, sourceKind, pendingCandidate, showNotice],
  );

  useEffect(() => {
    registerBrandHandler?.(() => goToStep(1));
  }, [registerBrandHandler, goToStep]);

  // Sub image (2 画像合成): convert to a canvas when chosen; the latest pick wins.
  const subPickRef = useRef(0);
  const handleSubImageSelected = useCallback((file: File) => {
    setSubFile(file);
    const pick = ++subPickRef.current;
    fileToCanvas(file)
      .then((c) => { if (pick === subPickRef.current) setSubCanvas(c); })
      .catch(() => { if (pick === subPickRef.current) setSubCanvas(null); });
  }, [fileToCanvas]);

  // R1b: 解放状態はサーバー由来の AccessSnapshot（AccessProvider）が単一の源。
  // docs/14 §A-3: 体験先行（preview）では編集機能は全部使える。保存できるかは
  // `access.isUnlocked` だけで決まり、ここでは変えない。
  const isPremium: boolean = access.isUnlocked || previewLocked;

  // ---- docs/14 §B: 1つ作る / セットで作る ----
  // どちらの状態も消さない（行き来しても設定とセットの中身は残る）。
  const [makeMode, setMakeMode] = useState<"single" | "set">("single");
  const [setItems, setSetItems] = useState<EmoteSetItem[]>(initialSetItems);
  const [setMaxEnabled] = useState(() => {
    const mem = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    return typeof mem === "number" && mem <= 4 ? SET_MAX_ENABLED_LOW_MEMORY : SET_MAX_ENABLED;
  });
  const animatedSource = isGifSource || isVideoSource;
  const setBlockedReason = animatedSource
    ? "GIF・動画は素材そのものが動いているため、セットでは作れません。"
    : !isPremium
      ? "セットで作るには、フォローまたは合言葉が必要です。"
      : null;
  const setMode = makeMode === "set" && setBlockedReason === null;
  const needsReauth = access.followEnabled && access.needsReauth;

  // fix7: 2 層モーダル制御（軽量 = FeatureLockHint / 本格 = FollowGateModal）
  const [showFollowGate, setShowFollowGate] = useState(false);
  const [followGateVariant, setFollowGateVariant] = useState<"lock_modal" | "key_icon" | "onboarding">("lock_modal");
  const [followGatePreviewSrc, setFollowGatePreviewSrc] = useState<string | undefined>(undefined);
  const [lockHint, setLockHint] = useState<{ label: string } | null>(null);

  const handleTrialLockClick = useCallback((featureLabel: string) => {
    if (canShowFeatureLockHint()) {
      setLockHint({ label: featureLabel });
    } else {
      setFollowGateVariant("key_icon");
      setShowFollowGate(true);
    }
  }, []);

  /**
   * 全保存経路共通のゲート (R1c, 仕様書 §9)。含まれる全ファイルを
   * /api/download-check で検証。403 access-required → 再認証パネル、
   * 400/429/503/通信失敗 → それぞれの説明（フォロー勧誘に変換しない）。
   */
  const onBeforeDownload = useCallback<DownloadGate>(
    async (files, assetType = "emote", platform = exportMode) => {
      if (!access.isUnlocked && access.followerPending) {
        showNotice("フォロー状態を確認しています…", "info");
        const fresh = await ensureFollowerFresh();
        if (!fresh?.isUnlocked) {
          setFollowGateVariant("lock_modal");
          setShowFollowGate(true);
          return false;
        }
      }
      const result = await requestDownloadPermission({ platform, assetType, files });
      if (result.allowed) return true;
      if (result.reason === "access-required" || result.reason === "site-locked") {
        const tinyVariant = variants.find((v) => v.size === 28);
        setFollowGatePreviewSrc(tinyVariant?.staticDataUrl);
        setFollowGateVariant("lock_modal");
        setShowFollowGate(true);
        return false;
      }
      showNotice(result.message, "error", 8000);
      return false;
    },
    [variants, exportMode, access.isUnlocked, access.followerPending, ensureFollowerFresh, showNotice],
  );

  // ---- step 1: choose (nothing replaces the confirmed work here) ----
  // 13 §2: one selection number for every pick / cancel, whatever the kind. An
  // asynchronous GIF validation adopts its file only while it is the latest.
  const selectionSeq = useRef(createSelectionSequence());
  const acceptFile = useCallback(
    (file: File, kind: UploadKind, opts?: { background?: BackgroundChoice }) => {
      const token = selectionSeq.current.next();
      if (kind === "gif") {
        // Validate before adopting so a broken file never clears the current work.
        showNotice("GIF を確認しています…", "info", 4000);
        void validateGifFile(file).then((r) => {
          if (!selectionSeq.current.isCurrent(token)) return; // superseded by a later pick / cancel
          if (!r.ok) {
            showNotice(r.message, "error", 8000);
            return;
          }
          dispatchSource({ type: "select", candidate: { kind: "gif", name: file.name, file } });
          dispatchSource({ type: "confirm", file, adjust: null });
          setSourceFile(file);
          if (config.animation.type !== "none") updateConfig({ animation: { type: "none" } });
          setStep(stepAfterSelect("gif"));
          scrollTop();
        });
        return;
      }
      // Static image or video: a candidate for step 2; the confirmed source is untouched.
      dispatchSource({ type: "select", candidate: { kind, name: file.name, file } });
      setBackground(opts?.background ?? "remove");
      setStep(stepAfterSelect(kind));
      scrollTop();
    },
    [config.animation.type, setSourceFile, showNotice, updateConfig],
  );

  const handleFileAccepted = useCallback((file: File, kind: UploadKind) => acceptFile(file, kind), [acceptFile]);
  const handleSampleSelected = useCallback((file: File) => acceptFile(file, "image", { background: "keep" }), [acceptFile]);
  const handleFaceSelected = useCallback((file: File) => acceptFile(file, "image"), [acceptFile]);

  // ---- step 2: prepare ----
  const target = adjustTarget(source);
  const targetForView = target ? { file: target.file, kind: target.kind, name: target.name, adjust: target.adjust as import("./ImageAdjustEditor").AdjustState | null, isCandidate: target.isCandidate } : null;

  const applyBackgroundChoice = useCallback(
    (choice: BackgroundChoice, quality: BgRemovalQuality) => {
      setBackground(choice);
      setSkipBgRemoval(choice === "keep");
      setBgRemovalQuality(quality);
    },
    [setSkipBgRemoval, setBgRemovalQuality],
  );

  const adoptImage = useCallback(
    (file: File, adjust: AdjustDecision["state"], choice: BackgroundChoice, quality: BgRemovalQuality) => {
      applyBackgroundChoice(choice, quality);
      dispatchSource({ type: "confirm", file, adjust });
      setSourceFile(file);
      setStep(3);
      scrollTop();
    },
    [applyBackgroundChoice, setSourceFile],
  );

  const handleAdjustConfirm = useCallback((d: AdjustDecision) => adoptImage(d.file, d.state, d.background, d.quality), [adoptImage]);

  const handleUseUnadjusted = useCallback(
    (choice: BackgroundChoice, quality: BgRemovalQuality) => {
      if (!target) return;
      adoptImage(target.file, null, choice, quality);
    },
    [target, adoptImage],
  );

  /** Candidate dropped (or re-adjust closed without changes): back to the confirmed work. */
  const handleAdjustCancel = useCallback(() => {
    selectionSeq.current.next(); // an earlier GIF validation must not adopt after a cancel
    dispatchSource({ type: "cancel" });
    setStep(confirmed && sourceFile ? 3 : 1);
    scrollTop();
  }, [confirmed, sourceFile]);

  const handleVideoConfirm = (decoded: DecodedVideo) => {
    if (!target) return;
    dispatchSource({ type: "confirm", file: target.file, adjust: null });
    ingestVideoSource(decoded, target.isCandidate ? target.file : undefined);
    if (config.animation.type !== "none") updateConfig({ animation: { type: "none" } });
    setStep(3);
    scrollTop();
  };

  const handleVideoCancel = () => handleAdjustCancel();

  /** 「位置を調整」 / 「切り出し直す」 from the editor: step 2 on the confirmed original. */
  const canRevisit = !!confirmed && !!sourceFile && confirmed.kind !== "gif";

  const handleContentAdjust = useCallback((dx: number, dy: number, ds: number) => {
    updateConfig({
      contentOffsetX: config.contentOffsetX + dx,
      contentOffsetY: config.contentOffsetY + dy,
      contentScale: Math.max(0.5, Math.min(2.0, config.contentScale + ds)),
    } as Partial<EmoteConfig>);
  }, [config.contentOffsetX, config.contentOffsetY, config.contentScale, updateConfig]);

  const handleResetPosition = useCallback(() => {
    updateConfig({ contentOffsetX: 0, contentOffsetY: 0, contentScale: 1.0 } as Partial<EmoteConfig>);
  }, [updateConfig]);

  // ---- docs/14 §A-4: keep the work across the Twitch login round trip ----
  // Latest studio state for the collector (a ref, so the registered function
  // never goes stale and registering does not depend on every state value).
  const stashStateRef = useRef({ confirmed, sourceFile, bgRemovedCanvas, skipBgRemoval, bgRemovalQuality, config, exportMode, step, tool, subFile, isAnimated: isGifSource || isVideoSource, makeMode, setItems });
  useEffect(() => {
    stashStateRef.current = { confirmed, sourceFile, bgRemovedCanvas, skipBgRemoval, bgRemovalQuality, config, exportMode, step, tool, subFile, isAnimated: isGifSource || isVideoSource, makeMode, setItems };
  });

  useEffect(() => {
    setStashCollector(async (): Promise<WorkStash | null> => {
      const st = stashStateRef.current;
      const c = st.confirmed;
      if (!c || !st.sourceFile) return null; // nothing built yet
      // The prepared base (background removed + brush edits) is what cannot be
      // recomputed, so it travels with the source. Animated sources have none.
      const base = !st.isAnimated && st.bgRemovedCanvas ? await canvasToPng(st.bgRemovedCanvas) : null;
      return {
        v: STASH_VERSION,
        savedAt: Date.now(),
        kind: c.kind,
        name: c.name,
        file: stashFile(c.file),
        original: c.original !== c.file ? stashFile(c.original) : null,
        adjust: c.adjust,
        base,
        skipBgRemoval: st.skipBgRemoval,
        quality: st.bgRemovalQuality,
        config: st.config,
        exportMode: st.exportMode,
        step: st.step,
        tool: st.tool,
        sub: st.subFile ? stashFile(st.subFile) : null,
        set: { mode: st.makeMode, items: st.setItems },
      };
    });
    return () => setStashCollector(null);
  }, []);

  // Pick the stash up once after mounting (StrictMode re-runs effects; the ref
  // makes the read-and-delete happen a single time).
  const restoreStarted = useRef(false);
  useEffect(() => {
    if (restoreStarted.current) return;
    restoreStarted.current = true;
    void (async () => {
      const found = await takeWorkStash();
      if (found.status === "expired") {
        showNotice("ログイン前の作業は 1 時間を過ぎたため引き継げませんでした。画像を選び直してください。", "warn", 10000);
        return;
      }
      if (found.status !== "ok") return;
      const s = found.stash;
      const file = reviveFile(s.file);
      const original = s.original ? reviveFile(s.original) : file;

      const animType = s.config.animation?.type;
      const knownAnim = animType === "none" || ANIMATION_LIST.some((a) => a.id === animType);
      updateConfig(knownAnim ? s.config : { ...s.config, animation: { ...s.config.animation, type: "none" } });
      setExportMode(s.exportMode);
      if ((TOOLS as readonly string[]).includes(s.tool)) setTool(s.tool as EditorTool);
      if (s.sub) handleSubImageSelected(reviveFile(s.sub));
      if (s.set) {
        // docs/14 §B: セットの中身も引き継ぐ（検査してから。壊れていれば初期状態のまま）
        const revived = reviveSetItems(s.set.items, new Set(ANIMATION_LIST.map((a) => a.id)));
        if (revived) setSetItems(revived);
        if (s.set.mode === "set" && s.kind === "image") setMakeMode("set");
      }

      if (s.kind === "video") {
        // Decoded frames are not kept; the trim has to be confirmed again.
        dispatchSource({ type: "select", candidate: { kind: "video", name: s.name, file: original } });
        setStep(2);
        scrollTop();
        showNotice("ログイン前の設定を引き継ぎました。動画は、使う範囲をもう一度確定してください。", "info", 10000);
        return;
      }

      dispatchSource({ type: "select", candidate: { kind: s.kind, name: s.name, file: original } });
      dispatchSource({ type: "confirm", file, adjust: s.adjust });
      setBackground(s.skipBgRemoval ? "keep" : "remove");
      setSkipBgRemoval(s.skipBgRemoval);
      setBgRemovalQuality(s.quality);
      if (s.base) {
        try {
          await restoreSource(file, s.base);
        } catch {
          setSourceFile(file); // base unreadable: process the file again
        }
      } else {
        setSourceFile(file);
      }
      setStep(s.step === 4 ? 4 : 3);
      scrollTop();
      showNotice("ログイン前の画像と設定を引き継ぎました。", "info", 8000);
    })();
    // Runs once on mount; the setters and callbacks used are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openGate = useCallback((variant: "lock_modal" | "key_icon" | "onboarding", previewSrc?: string) => {
    setFollowGateVariant(variant);
    setFollowGatePreviewSrc(previewSrc);
    setShowFollowGate(true);
  }, []);

  const hasPositionAdjustment = config.contentOffsetX !== 0 || config.contentOffsetY !== 0 || config.contentScale !== 1.0;
  const isRemoving = stage === "removing-background";

  const selectionLabel = isGifSource
    ? "GIF の動き"
    : isVideoSource
      ? "動画の動き"
      : config.animation.type === "none"
        ? "動きなし"
        : ANIMATION_LIST.find((a) => a.id === config.animation.type)?.label ?? config.animation.type;
  const largestVariant = variants.length > 0 ? variants.reduce((a, b) => (a.size > b.size ? a : b)) : null;

  // 12 §1: outputs are "current" only when the generation that produced them is the requested one.
  const condition = outputCondition({ requestedGen, outputGen, failedGen, stage, variantCount: variants.length });

  const scrollToPreview = useCallback(() => {
    document.getElementById("preview-area")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }, []);

  return (
    <>
      {needsReauth && (
        <ReauthBanner variant={access.grants.includes("passphrase") ? "subscriber" : "default"} />
      )}

      <div className="flex-1 w-full max-w-[1456px] mx-auto px-4 md:px-6 lg:px-10">
        <StepNav current={step} context={stepContext} onSelect={goToStep} onBlocked={(r) => showNotice(r, "warn")} />

        {notice && (
          <div
            role="status"
            aria-live="polite"
            className={`fixed left-1/2 -translate-x-1/2 bottom-6 z-50 max-w-[min(90vw,600px)] px-5 py-3 rounded-[10px] text-[12px] shadow-[0_8px_30px_#0008] ${
              notice.kind === "error" ? "bg-[#3a2326] text-studio-danger border border-[#6b3a3f]" : notice.kind === "warn" ? "bg-[#3a3322] text-studio-warn border border-[#6b5a2c]" : "bg-[#eee4ff] text-[#2a193b]"
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* ---------- 1. 画像を選ぶ ---------- */}
        <div hidden={step !== 1}>
          {previewLocked && (
            <p className="max-w-[980px] mx-auto mb-5 md:mb-7 text-center text-[12px] md:text-[13px] leading-relaxed text-studio-text bg-[#2a2140] border border-[#5b4580] rounded-[10px] px-4 py-3" role="note">
              <b className="font-bold">保存の手前まで、ぜんぶ試せます。</b>
              <span className="text-studio-muted">
                {" "}保存には{access.followEnabled ? <> Twitch で <span className="text-studio-accent font-semibold">@{TWITCH_CHANNEL}</span> のフォロー、または合言葉</> : " 合言葉"}が必要です。
              </span>
            </p>
          )}
          <UploadPanel onFileAccepted={handleFileAccepted} onSampleSelected={handleSampleSelected} hasImage={hasSource}>
            <div className="space-y-4">
              {pendingCandidate && (
                <p className="text-[12px] text-studio-warn bg-[#3a3322] border border-[#6b5a2c] rounded-[10px] px-4 py-3" role="status">
                  「{candidate?.name}」はまだ確定していません。「画像を整える」で確定するか、選び直しをやめると今の画像に戻ります。
                  <button type="button" onClick={() => goToStep(2)} className={`${textBtn} ml-2`}>画像を整えるへ</button>
                </p>
              )}
              <VideoFaceExtractor onFaceSelected={handleFaceSelected} />
              {!isPremium && (
                <div className="flex justify-center">
                  <TrialBadge variant="badge-only" />
                </div>
              )}
              <AccessStatusPanel onOpenGate={() => openGate("onboarding")} />
            </div>
          </UploadPanel>
        </div>

        {/* ---------- 2. 画像を整える ---------- */}
        {step === 2 && (
          <AdjustView
            target={targetForView}
            hasConfirmed={hasSource}
            background={background}
            quality={bgRemovalQuality}
            onConfirm={handleAdjustConfirm}
            onUseUnadjusted={handleUseUnadjusted}
            onCancel={handleAdjustCancel}
            onVideoConfirm={handleVideoConfirm}
            onVideoCancel={handleVideoCancel}
          />
        )}

        {/* ---------- 3. 編集する ---------- */}
        <div hidden={step !== 3}>
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3 mb-4">
            <div>
              <p className="text-[10px] tracking-[.15em] font-semibold text-studio-accent mb-1">03 / MAKE IT YOURS</p>
              <h1 className="text-[23px] md:text-[27px] font-bold leading-tight">表情に、ひと工夫。</h1>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-studio-muted">
              <span aria-hidden className="w-1.5 h-1.5 rounded-full bg-studio-good" />
              <span className="max-w-[190px] truncate">{sourceName}</span>
              <button type="button" onClick={() => goToStep(1)} className={`${textBtn} ml-auto`}>画像を変更</button>
            </div>
          </div>

          {/* processing / failure states (09 §状態と例外) */}
          {isRemoving && (
            <div className="mb-4 bg-studio-surface border border-studio-stroke rounded-studio p-4 space-y-2" role="status" aria-live="polite">
              <div className="flex items-center gap-2 text-[13px] text-studio-text">
                <SpinnerIcon />
                {bgRemovalQuality === "quality" ? "背景を消しています（高精度）" : "背景を消しています"}
              </div>
              <div className="w-full bg-studio-raised rounded-full h-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
                <div className="bg-studio-accent h-2 rounded-full transition-all duration-300" style={{ width: `${progress}%` }} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11px] text-studio-muted">初回は AI モデルの読み込みが必要です（約 30MB）</p>
                <button type="button" onClick={cancelBgRemoval} className={`${secondaryBtn} min-h-[36px] text-[12px] px-3 py-1.5`}>
                  キャンセルして元画像で続ける
                </button>
              </div>
            </div>
          )}
          {bgRemovalFailed && (
            <div className="mb-4 bg-[#3a2326] border border-[#6b3a3f] rounded-studio p-4 space-y-3" role="alert">
              <p className="text-[13px] text-studio-danger">背景を消せませんでした。元の画像のまま続けるか、もう一度試せます。</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={useOriginalImage} className={`${primaryBtn} min-h-[40px] text-[12px]`}>元画像で続ける</button>
                <button type="button" onClick={retryBgRemoval} className={`${secondaryBtn} min-h-[40px] text-[12px]`}>再試行</button>
                <button type="button" onClick={() => goToStep(1)} className={textBtn}>画像を変更</button>
              </div>
            </div>
          )}
          {errorMessage && (
            <div className="mb-4 text-[12px] px-4 py-3 rounded-[10px] bg-[#3a2326] border border-[#6b3a3f] text-studio-danger" role="alert">
              {errorMessage}
            </div>
          )}
          {isGifSource && (
            <div className="mb-4 text-[12px] px-4 py-3 rounded-[10px] bg-studio-surface border border-studio-stroke text-studio-muted">
              <span className="font-semibold text-studio-text">GIF の動きをそのまま使います</span> — {gifFrameCount} フレームを各サイズで再エンコードします。フチ・文字・フレームは全フレームに掛かります。
              {gifNotice && <span className="block mt-1 text-studio-warn">{gifNotice}</span>}
            </div>
          )}
          {isVideoSource && (
            <div className="mb-4 text-[12px] px-4 py-3 rounded-[10px] bg-studio-surface border border-studio-stroke text-studio-muted">
              <span className="font-semibold text-studio-text">動画の動きをそのまま使います</span> — {videoFrameCount} フレームを各サイズで再エンコードします。
              {canRevisit && <button type="button" onClick={() => goToStep(2)} className={`${textBtn} ml-2`}>切り出し直す</button>}
            </div>
          )}

          {/* Brush editor for manual bg adjustment */}
          {stage === "brush-editing" && bgRemovedBlob && originalBlob && (
            <div className="mb-4 bg-studio-surface border border-studio-stroke rounded-studio p-4">
              <h2 className="text-[15px] font-bold mb-1">背景の仕上げ</h2>
              <p className="text-[12px] text-studio-muted mb-3">消しすぎた所を戻したり、残った背景を消したりできます。そのままでよければ「スキップ」。</p>
              {bgMaskVerdict === "unreliable" && (
                <p role="status" className="text-[12px] text-[#f1d08a] bg-[#2d2718] border border-[#5b4a22] rounded-[9px] px-3 py-2 mb-3">
                  背景をうまく見分けられませんでした。欠けた所は「復元」ブラシで直せます。難しいときは「画像を整える」で、人物のまわりを広めに残すか「そのまま使う」を選んでください。
                </p>
              )}
              {bgMaskVerdict === "refined" && (
                <p className="text-[11px] text-studio-muted mb-3">薄くなっていた部分を自動で補いました。背景が残った所は「消しゴム」で消せます。</p>
              )}
              <BrushEditor bgRemovedBlob={bgRemovedBlob} originalBlob={originalBlob} onConfirm={handleBrushConfirm} onSkip={handleBrushSkip} />
            </div>
          )}

          {/* docs/14 §B-2: 1つ作る / セットで作る（初期値は 1つ作る） */}
          <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="作り方">
            <button type="button" aria-pressed={!setMode} onClick={() => setMakeMode("single")} className={`${chipBtn} ${!setMode ? chipBtnActive : ""}`}>1つ作る</button>
            <button
              type="button"
              aria-pressed={setMode}
              aria-disabled={setBlockedReason !== null}
              onClick={() => {
                if (setBlockedReason) {
                  showNotice(setBlockedReason, "warn");
                  return;
                }
                setMakeMode("set");
              }}
              className={`${chipBtn} ${setMode ? chipBtnActive : ""} ${setBlockedReason ? "opacity-50" : ""}`}
            >
              セットで作る
            </button>
            <span className="text-[11px] text-studio-muted">
              {setBlockedReason ?? (setMode ? "文字と動きの違うエモートを、まとめて作ります。" : "同じ画像から、草・GG・ないす…をまとめて作れます。")}
            </span>
          </div>
          <div hidden={!setMode} className="mb-4">
            <SetBuilder
              base={config}
              items={setItems}
              onItemsChange={setSetItems}
              source={bgRemovedCanvas}
              sub={subCanvas}
              watermark={previewLocked}
              maxEnabled={setMaxEnabled}
              active={setMode && step === 3 && stage === "ready"}
              onGoExport={() => goToStep(4)}
            />
            <p className="text-[11px] text-studio-muted mt-3">
              ↓ ここから下は全体の設定です。「飾り」のフチ・フレームと「文字」のフォント・色は、セットの全部に反映されます（ここで選ぶ文字と動きは「1つ作る」用です）。
            </p>
          </div>

          {/* 12 §4: two columns from md with a 260px minimum sample column and a
              flexible inspector (fits 768px with the 24px outer padding). */}
          <div className={`grid grid-cols-1 ${setMode ? "" : "md:grid-cols-[minmax(260px,.82fr)_minmax(0,1.18fr)]"} gap-4 lg:gap-6 items-start`}>
            <div id="preview-area" hidden={setMode} className="md:sticky md:top-4 scroll-mt-4 min-w-0">
              <PreviewArea
                variants={variants}
                stage={stage}
                exportMode={exportMode}
                selectionLabel={selectionLabel}
                hasText={!!(config.text.customText.trim() || config.text.preset)}
                textPosition={config.text.position}
                badgeSettings={config.badge}
                bgRemovedCanvas={bgRemovedCanvas}
                onContentAdjust={isGifSource || isVideoSource ? undefined : handleContentAdjust}
                onGoAdjust={canRevisit && confirmed?.kind === "image" ? () => goToStep(2) : null}
                onGoExport={() => goToStep(4)}
                updating={condition === "updating"}
                renderFailed={condition === "failed"}
                onRetryRender={retryRender}
              />
            </div>
            <div className="min-w-0">
              <SettingsPanel
                config={config}
                onConfigChange={updateConfig}
                disabled={!sourceFile || isRemoving}
                isPremium={isPremium}
                onTrialLockClick={handleTrialLockClick}
                subFile={subFile}
                onSubImageSelected={handleSubImageSelected}
                bgRemovedCanvas={bgRemovedCanvas}
                subCanvas={subCanvas}
                isAnimatedSource={isGifSource || isVideoSource}
                tool={tool}
                onToolChange={setTool}
                onGoAdjust={canRevisit && confirmed?.kind === "image" ? () => goToStep(2) : null}
                onRetryBgRemoval={retryBgRemoval}
                onUseOriginal={useOriginalImage}
                onResetPosition={handleResetPosition}
                hasPositionAdjustment={hasPositionAdjustment}
                canRedoBackground={!!bgRemovedCanvas && stage === "ready" && !isGifSource && !isVideoSource}
                onBeforeDownload={onBeforeDownload}
              />
            </div>
          </div>
          <div className="h-20 md:h-0" aria-hidden />
        </div>
        {step === 3 && (
          <MobileDock previewSrc={largestVariant?.staticDataUrl ?? null} onPreview={scrollToPreview} onExport={() => goToStep(4)} />
        )}

        {/* ---------- 4. 保存する ---------- */}
        <div hidden={step !== 4 || !setMode}>
          <SetExportPanel
            base={config}
            items={setItems}
            source={bgRemovedCanvas}
            sub={subCanvas}
            watermark={previewLocked}
            exportMode={exportMode}
            onExportModeChange={setExportMode}
            onBeforeDownload={onBeforeDownload}
            onBack={() => goToStep(3)}
            locked={previewLocked}
            onUnlock={() => openGate("lock_modal", variants.find((v) => v.size === 28)?.staticDataUrl)}
          />
        </div>
        <div hidden={step !== 4 || setMode}>
          <ExportPanel
            variants={variants}
            condition={condition}
            requestedGen={requestedGen}
            onRetryRender={retryRender}
            exportMode={exportMode}
            onExportModeChange={setExportMode}
            selectionLabel={selectionLabel}
            animationType={config.animation.type}
            isAnimatedSource={isGifSource || isVideoSource}
            sourceFrameCount={isGifSource ? gifFrameCount : isVideoSource ? videoFrameCount : undefined}
            badgeSettings={config.badge}
            bgRemovedCanvas={bgRemovedCanvas}
            onBeforeDownload={onBeforeDownload}
            onBack={() => goToStep(3)}
            config={config}
            onConfigChange={updateConfig}
            locked={previewLocked}
            onUnlock={() => openGate("lock_modal", variants.find((v) => v.size === 28)?.staticDataUrl)}
          />
        </div>
      </div>

      <FeatureLockHint
        open={lockHint !== null}
        onClose={() => setLockHint(null)}
        featureLabel={lockHint?.label ?? ""}
        onPromoteToFullModal={() => {
          setFollowGateVariant("key_icon");
          setShowFollowGate(true);
        }}
      />

      <FollowGateModal
        open={showFollowGate}
        onClose={() => setShowFollowGate(false)}
        variant={followGateVariant}
        previewSrc={followGatePreviewSrc}
        sourceKind={sourceKind}
      />
    </>
  );
}
