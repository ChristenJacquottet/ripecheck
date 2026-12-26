import Image from "next/image";
import { ImageUp, Settings2, SwitchCamera, X, type LucideIcon } from "lucide-react";
import { CAMERA_SCREEN } from "@/lib/facts";
import { cn } from "@/lib/utils";

const CORNERS = [
  "left-0 top-0 rounded-tl-2xl border-l-[3px] border-t-[3px]",
  "right-0 top-0 rounded-tr-2xl border-r-[3px] border-t-[3px]",
  "bottom-0 left-0 rounded-bl-2xl border-b-[3px] border-l-[3px]",
  "bottom-0 right-0 rounded-br-2xl border-b-[3px] border-r-[3px]",
] as const;

/** The scanner's four corner brackets. */
export function Brackets({ className }: { className?: string }) {
  return CORNERS.map((corner) => (
    <span key={corner} className={cn("absolute size-10 border-lime", corner, className)} />
  ));
}

function RoundIcon({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span
      className={cn(
        "grid size-11 place-items-center rounded-full border border-white/12 bg-white/15 text-white",
        className,
      )}
    >
      <Icon className="size-5" />
    </span>
  );
}

/**
 * The web scanner's camera screen with an avocado in view, redrawn from
 * web/src/ui/CameraView.tsx at 393 x 852. The brackets sit where the real scanner put them when it
 * was shown this same picture. If the scanner changes, change this too.
 */
export function CameraScreen() {
  const { left, top, width, height } = CAMERA_SCREEN.frame;
  return (
    <div className="absolute inset-0 flex flex-col bg-chrome text-white">
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <Image src={CAMERA_SCREEN.photo} alt="" fill preload sizes="310px" className="object-cover" />

        <div
          className="absolute rounded-[1.5rem] shadow-[0_0_0_60rem_rgb(11_16_11/0.46)] ring-1 ring-lime/60"
          style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
        >
          <Brackets className="size-11" />
        </div>

        <div className="absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-chrome/80 to-transparent px-4 pb-8 pt-15">
          <RoundIcon icon={X} />
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-chrome/70 px-3 py-1.5 text-xs font-medium">
            <span className="size-2 rounded-full bg-lime" />
            {CAMERA_SCREEN.status}
          </span>
          <RoundIcon icon={Settings2} />
        </div>

        <div className="absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-chrome/85 to-transparent px-4 pb-4 pt-16">
          <span className="rounded-full border border-white/15 bg-chrome/75 px-4 py-2 text-sm font-medium text-white/90">
            {CAMERA_SCREEN.chip}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-3 items-center border-t border-white/10 bg-chrome px-6 pb-8.5 pt-4">
        <RoundIcon icon={ImageUp} className="size-12 justify-self-start" />
        <span className="grid size-19 place-items-center justify-self-center rounded-full border-4 border-lime">
          <span className="size-[3.6rem] rounded-full bg-white" />
        </span>
        <RoundIcon icon={SwitchCamera} className="size-12 justify-self-end" />
      </div>
    </div>
  );
}
