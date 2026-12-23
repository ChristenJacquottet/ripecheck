import { useId, useState } from 'react';
import { Check, ImageDown, NotebookPen } from 'lucide-react';
import { ChoiceChips } from '@/components/choice';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { makeRecord, normaliseFruitId, savePhoto, type FieldLogRecord, type FirmnessAnswer } from '../app/fieldLog';
import type { CapturedImage } from '../capture/machine';
import type { CropRect } from '../crop/geometry';
import type { AnalysisOutcome, AppMode } from '../inference/outcome';

interface Props {
  outcome: AnalysisOutcome;
  /** Real photos only: drawn gallery samples are never logged as field data. */
  image: CapturedImage & { source: 'camera' | 'upload' };
  crop: CropRect;
  mode: AppMode;
  qualityIssue: string | null;
  viewIndex: number;
  lastFruitId: string;
  onAdd: (record: FieldLogRecord) => void;
}

type FirmnessChoice = FirmnessAnswer | 'none';
const FIRMNESS: { value: FirmnessChoice; label: string }[] = [
  { value: 'none', label: 'Not checked' },
  { value: 'firm', label: 'Firm' },
  { value: 'slight-give', label: 'Slight give' },
  { value: 'soft', label: 'Soft' },
  { value: 'very-soft', label: 'Very soft' },
];

/**
 * Field test mode: tag this result with a fruit ID, optionally record a hand-firmness
 * answer, then log it locally and save the photo. Every input sits above the save button
 * and locks once saved, so what is on screen is exactly what was logged.
 */
export function FieldLogBar({ outcome, image, crop, mode, qualityIssue, viewIndex, lastFruitId, onAdd }: Props) {
  const [fruit, setFruit] = useState(lastFruitId);
  const [saved, setSaved] = useState<FieldLogRecord | null>(null);
  const [firmness, setFirmness] = useState<FirmnessChoice>('none');
  const [photoSaved, setPhotoSaved] = useState<boolean | null>(null);
  const id = normaliseFruitId(fruit);
  const errorId = useId();
  const invalid = fruit.trim() !== '' && !id;

  const save = async () => {
    if (!id || saved) return;
    const record = makeRecord({
      fruitId: id,
      outcome,
      crop,
      image,
      mode,
      at: new Date(),
      userAgent: navigator.userAgent,
      firmnessAnswer: firmness === 'none' ? null : firmness,
      qualityIssue,
      viewIndex,
    });
    onAdd(record);
    setSaved(record);
    setPhotoSaved(await savePhoto(image.canvas, record.image_file));
  };

  return (
    <section className="space-y-4 rounded-xl border border-dashed bg-card/70 p-4" aria-labelledby={`${errorId}-title`} data-testid="field-log-bar">
      <div className="flex items-center justify-between gap-2">
        <h3 id={`${errorId}-title`} className="flex items-center gap-2 font-sans text-sm font-semibold">
          <NotebookPen className="size-4 text-primary" aria-hidden="true" /> Field test
        </h3>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground" data-testid="field-view">
          {viewIndex > 1 ? `View ${viewIndex} of ${viewIndex}` : 'View 1'}
        </span>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="fruit-id" className="text-xs text-muted-foreground">
          Fruit ID (sticker or tray number)
        </Label>
        <Input
          id="fruit-id"
          value={fruit}
          onChange={(e) => setFruit(e.target.value)}
          placeholder="e.g. A07"
          autoCapitalize="characters"
          autoComplete="off"
          disabled={!!saved}
          className="h-11"
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
        />
        {invalid && (
          <p id={errorId} className="text-xs text-destructive">
            Use letters, numbers, - or _ (up to 32 characters).
          </p>
        )}
      </div>

      <ChoiceChips
        legend="Optional: does it yield to gentle pressure?"
        hint="Kept in the field log only — not used in the answer."
        options={FIRMNESS}
        value={firmness}
        onChange={setFirmness}
        disabled={!!saved}
        testId="firmness"
      />

      <Button type="button" size="lg" className="h-12 w-full" onClick={() => void save()} disabled={!id || !!saved}>
        {saved ? <Check aria-hidden="true" /> : <ImageDown aria-hidden="true" />}
        {saved ? 'Saved' : 'Log + save photo'}
      </Button>

      <p className="text-xs text-muted-foreground" role="status">
        {saved ? (
          <>
            Logged <span className="font-mono">{saved.sample_id}</span>
            {photoSaved === false ? ' (the photo download did not start; the log entry is kept)' : (
              <>
                {' '}and downloaded <span className="font-mono">{saved.image_file}</span>
              </>
            )}
            . Export the log from Settings. Start a new scan for the next view or fruit.
          </>
        ) : (
          'Stays in this browser until you export it from Settings. Nothing is uploaded.'
        )}
      </p>
    </section>
  );
}
