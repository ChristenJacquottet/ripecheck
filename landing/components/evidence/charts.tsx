import type { GateMiss, LightingRow } from "@/lib/facts";
import { LIGHTING_META } from "@/lib/facts";
import { cn } from "@/lib/utils";

const percent = (value: number, [min, max]: readonly [number, number]) => ((value - min) / (max - min)) * 100;

/**
 * One missed criterion against its gate. The tinted side is where a result has to land; the
 * chili dot is the figure the gate reads. Decorative: the card prints the same numbers.
 */
export function MissChart({ miss }: { miss: GateMiss }) {
  const x = (value: number) => percent(value, miss.domain);
  const gate = x(miss.gate);
  const several = miss.readings.length > 1;
  return (
    <div aria-hidden="true" className="relative h-28 overflow-hidden rounded-xl bg-well">
      <span
        className="absolute inset-y-0 bg-lime/55"
        style={miss.passes === "above" ? { left: `${gate}%`, right: 0 } : { left: 0, right: `${100 - gate}%` }}
      />
      <span className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-skin" style={{ left: `${gate}%` }} />
      <span
        className={cn("absolute bottom-1.5 text-[0.8125rem] font-medium", miss.passes === "above" ? "pl-2" : "-translate-x-full pr-2")}
        style={{ left: `${gate}%` }}
      >
        Passes
      </span>
      {miss.readings.map((reading, index) => {
        const top = several ? 26 + index * 30 : 46;
        const read = reading.ci ? reading.ci[0] : reading.value;
        return (
          <div key={reading.label} className="contents">
            {reading.ci ? (
              <>
                <span
                  className="absolute h-1.5 -translate-y-1/2 rounded-full bg-skin"
                  style={{ top, left: `${x(reading.ci[0])}%`, width: `${x(reading.ci[1]) - x(reading.ci[0])}%` }}
                />
                <span
                  className="absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-skin bg-card"
                  style={{ top, left: `${x(reading.value)}%` }}
                />
              </>
            ) : null}
            <span
              className="absolute size-[1.125rem] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-skin bg-chili"
              style={{ top, left: `${x(read)}%` }}
            />
            {several ? (
              <span
                className="absolute -translate-y-1/2 text-[0.8125rem] font-medium"
                style={
                  index === 0
                    ? { top, right: `calc(${100 - x(read)}% + 0.875rem)` }
                    : { top, left: `calc(${x(reading.ci?.[1] ?? reading.value)}% + 0.375rem)` }
                }
              >
                {reading.label}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

const LIGHT_DOMAIN = [0.2, 0.85] as const;
const lightX = (value: number) => `${percent(value, LIGHT_DOMAIN)}%`;

/** One model under two lights. A long line is a long fall. The table beside it holds the numbers. */
export function LightingTrack({ row }: { row: LightingRow }) {
  return (
    <div aria-hidden="true" className="relative h-8 w-full">
      <span className="absolute inset-x-0 top-1/2 h-px bg-rule" />
      <span className="absolute inset-y-0 border-l-[1.5px] border-dashed border-moss" style={{ left: lightX(LIGHTING_META.constantClass) }} />
      <span
        className="absolute top-1/2 h-1 -translate-y-1/2 bg-skin"
        style={{ left: lightX(row.store), right: `${100 - percent(row.studio, LIGHT_DOMAIN)}%` }}
      />
      <span
        className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-skin bg-chili"
        style={{ left: lightX(row.store) }}
      />
      <span
        className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-skin bg-market"
        style={{ left: lightX(row.studio) }}
      />
    </div>
  );
}

export function LightingLegend({ className }: { className?: string }) {
  return (
    <ul className={cn("flex flex-wrap items-center gap-x-6 gap-y-2 text-[0.9375rem]", className)}>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="size-4 rounded-full border-2 border-skin bg-market" />
        Studio photos
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="size-4 rounded-full border-2 border-skin bg-chili" />
        Same photos, simulated store light
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="h-4 border-l-[1.5px] border-dashed border-moss" />
        Always giving one answer, {LIGHTING_META.constantClass.toFixed(2)}
      </li>
    </ul>
  );
}
