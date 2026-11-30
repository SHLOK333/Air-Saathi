"use client";

import { Hand } from "lucide-react";

export function GestureControl({
  enabled,
  status,
  onEnable,
}: {
  enabled: boolean;
  status: string;
  onEnable: () => void;
}) {
  return (
    <div className="rounded-[18px] border border-[#c6c6c8]/60 bg-[#f5f5f7] p-4 space-y-3">
      <div className="flex items-start gap-3">
        <Hand className="mt-0.5 h-5 w-5 shrink-0" />
        <div className="min-w-0">
          <p className="text-sm font-bold">iPhone Spatial Gestures</p>
          <p className="mt-1 text-xs leading-relaxed text-[#6e6e73]">
            Turn left/right to select an agent, nod twice to wake or approve, shake twice to
            decline or end.
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onEnable}
        className="pressable w-full rounded-full bg-black py-2.5 text-sm font-semibold text-white"
      >
        {enabled ? "Gestures Enabled" : "Enable iPhone Gestures"}
      </button>
      {status && <p className="text-xs font-medium text-[#6e6e73]">{status}</p>}
      <p className="text-[11px] leading-relaxed text-[#6e6e73]">
        Safari cannot expose native AirPods head-motion data to a web page. This uses iPhone
        motion sensors as the PWA fallback.
      </p>
    </div>
  );
}
