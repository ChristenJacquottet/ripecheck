// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testMetadata } from '../test/helpers';
import { App } from './App';
import type { MediaDevicesLike } from './capture/camera';
import type { LoadResult } from './inference/adapter';
import { goldenPattern } from './inference/preprocess';
import { DESKTOP_BYPASS_KEY, DESKTOP_HANDOFF_QUERY } from './ui/DesktopHandoff';
import { FULLSCREEN_SCANNER_QUERY } from './ui/modalLayer';

vi.mock('./capture/image', async (orig) => {
  const actual = await orig<typeof import('./capture/image')>();
  return {
    ...actual,
    decodeImageFile: vi.fn(async () => Object.assign(document.createElement('canvas'), { width: 64, height: 48 })),
    readPixels: vi.fn(() => goldenPattern(64, 48)),
  };
});

const noModel = async (): Promise<LoadResult> => ({
  ok: false,
  outcome: { status: 'unavailable', reason: 'no-model', detail: 'No validated ripeness model is installed in this build, so RipeCheck will not guess.' },
});

function fakeStream() {
  const track = { stop: vi.fn(), readyState: 'live' };
  track.stop.mockImplementation(() => (track.readyState = 'ended'));
  return { stream: { getTracks: () => [track] } as unknown as MediaStream, track };
}

const jpeg = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])], 'avocado.jpg', { type: 'image/jpeg' });

function setup(mediaDevices: MediaDevicesLike | null = null) {
  const user = userEvent.setup();
  const utils = render(<App mode="local" mediaDevices={mediaDevices} loadModel={noModel} support={() => 'ok'} />);
  return { user, ...utils };
}

async function openSettingsSamples(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Settings' }));
  return screen.getByTestId('sample-gallery');
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('App journey (local mode, no model)', () => {
  it('upload → seamless auto-frame & analysis → explicit unavailable → adjust crop → new scan', async () => {
    const { user } = setup();
    await user.upload(screen.getByTestId('file-input'), jpeg());
    expect(await screen.findByTestId('result-preview')).toBeInTheDocument();
    // No mandatory manual crop screen by default; CropEditor sits cleanly behind "Adjust crop".
    expect(screen.queryByTestId('crop-frame')).toBeNull();
    const outcome = await screen.findByTestId('analysis-outcome');
    expect(outcome).toHaveAttribute('data-status', 'unavailable');
    expect(outcome).toHaveTextContent('Model unavailable');
    expect(document.body.textContent).not.toMatch(/\b(ripe|unripe|not ripe|accuracy)\b/i);
    expect(screen.getByTestId('color-experiment')).toHaveTextContent('Color experiment — not a ripeness result');

    await user.click(screen.getByRole('button', { name: 'Adjust crop' }));
    expect(await screen.findByTestId('crop-frame')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Analyse again' }));
    expect(await screen.findByTestId('analysis-outcome')).toHaveAttribute('data-status', 'unavailable');
    expect(screen.queryByTestId('crop-frame')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'New scan' }));
    expect(screen.getByRole('button', { name: 'Scan an avocado' })).toBeInTheDocument();
  });

  it('with auto-analyse off, analysis waits for the Analyse button in CropEditor', async () => {
    localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ autoAnalyse: false }));
    const { user } = setup();
    await user.upload(screen.getByTestId('file-input'), jpeg());
    await screen.findByTestId('crop-frame');
    expect(screen.queryByTestId('analysis-outcome')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Analyse' }));
    expect(await screen.findByTestId('analysis-outcome')).toHaveAttribute('data-status', 'unavailable');
  });

  it('field test mode logs a tagged record locally and offers export', async () => {
    localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ fieldMode: true }));
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(new Blob(['x'], { type: 'image/jpeg' })));
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const { user } = setup();
    await user.upload(screen.getByTestId('file-input'), jpeg());
    await screen.findByTestId('analysis-outcome');
    await user.type(screen.getByLabelText(/Fruit ID/), 'A07');
    await user.click(screen.getByRole('button', { name: 'Log + save photo' }));
    expect(await screen.findByText(/Logged/)).toBeInTheDocument();
    const stored = JSON.parse(localStorage.getItem('ripecheck.fieldlog.v1')!);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ fruit_id: 'A07', source: 'field', status: 'unavailable', image_width: 64, image_height: 48, app_mode: 'local', image_source: 'upload' });
    expect(stored[0].crop).toEqual({ x: 13, y: 5, size: 38 });
  });

  it('rejects an empty file and recovers without reload', async () => {
    const { user } = setup();
    await user.upload(screen.getByTestId('file-input'), new File([], 'empty.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('empty (0 bytes)');
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    await user.upload(screen.getByTestId('file-input'), jpeg());
    expect(await screen.findByTestId('result-preview')).toBeInTheDocument();
  });

  it('rejects a non-image file even if the picker filter is bypassed', async () => {
    setup();
    const user = userEvent.setup({ applyAccept: false });
    await user.upload(screen.getByTestId('file-input'), new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not a supported image');
  });

  it('keyboard moves and resizes the crop in source pixels via Adjust crop', async () => {
    const { user } = setup();
    await user.upload(screen.getByTestId('file-input'), jpeg());
    await screen.findByTestId('result-preview');
    await user.click(screen.getByRole('button', { name: 'Adjust crop' }));
    const frame = await screen.findByTestId('crop-frame');
    // 64×48 image → centred fallback crop 38 px square at (13, 5); keyboard step = 1 px
    expect(frame).toHaveAccessibleName('Crop area: 38 pixel square at 13, 5');
    frame.focus();
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowDown}');
    expect(frame).toHaveAccessibleName('Crop area: 38 pixel square at 15, 6');
    await user.keyboard('{Shift>}{ArrowUp}{/Shift}');
    expect(frame).toHaveAccessibleName('Crop area: 40 pixel square at 14, 5');
  });
});

describe('App desktop phone-handoff gate', () => {
  const stubDesktop = () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === DESKTOP_HANDOFF_QUERY,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  };
  afterEach(() => vi.unstubAllGlobals());

  it('shows the phone handoff QR screen on desktop fine-pointer viewports and bypasses in 1 click', async () => {
    stubDesktop();
    const user = userEvent.setup();
    render(<App mode="local" mediaDevices={null} loadModel={noModel} support={() => 'ok'} />);
    expect(screen.getByTestId('desktop-handoff')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'RipeCheck is built for your phone camera.' })).toBeInTheDocument();
    expect(screen.getByTestId('handoff-qr')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Continue on desktop anyway' }));
    expect(screen.queryByTestId('desktop-handoff')).toBeNull();
    expect(screen.getByRole('button', { name: 'Scan an avocado' })).toBeInTheDocument();
    expect(sessionStorage.getItem(DESKTOP_BYPASS_KEY)).toBe('1');
  });

  it('bypasses immediately for ?desktop=1, ?mode=simulation, and ?sample= deep links', () => {
    stubDesktop();
    window.history.replaceState({}, '', '/?desktop=1');
    const first = render(<App mode="local" mediaDevices={null} loadModel={noModel} support={() => 'ok'} />);
    expect(screen.queryByTestId('desktop-handoff')).toBeNull();
    expect(screen.getByRole('button', { name: 'Scan an avocado' })).toBeInTheDocument();
    first.unmount();

    window.history.replaceState({}, '', '/?mode=simulation');
    const second = render(<App mode="simulation" mediaDevices={null} loadModel={noModel} support={() => 'ok'} />);
    expect(screen.queryByTestId('desktop-handoff')).toBeNull();
    second.unmount();

    window.history.replaceState({}, '', '/?sample=ripe');
    render(
      <App
        mode="local"
        mediaDevices={null}
        loadModel={noModel}
        support={() => 'ok'}
        initialSample="ripe"
        sampleFile={async (id) => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2])], `ripecheck-sample-${id}.png`, { type: 'image/png' })}
      />,
    );
    expect(screen.queryByTestId('desktop-handoff')).toBeNull();
  });
});

describe('App sample runner (Settings → Try a sample and ?sample= deep links)', () => {
  const fakeSample = () => vi.fn(async (id: string) => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2])], `ripecheck-sample-${id}.png`, { type: 'image/png' }));

  it('keeps the start screen uncluttered and runs drawn samples cleanly from Settings', async () => {
    const sampleFile = fakeSample();
    const user = userEvent.setup();
    render(<App mode="local" mediaDevices={null} loadModel={noModel} support={() => 'ok'} sampleFile={sampleFile} />);
    expect(screen.queryByTestId('sample-gallery')).toBeNull();

    const gallery = await openSettingsSamples(user);
    expect(within(gallery).getAllByRole('button')).toHaveLength(5);
    expect(gallery).toHaveTextContent('Computer-drawn illustrations, not photos');
    await user.click(screen.getByRole('button', { name: /^Try sample: Ripe\./ }));
    expect(sampleFile).toHaveBeenCalledWith('ripe');
    expect(await screen.findByTestId('shopper-headline')).toHaveTextContent('No ripeness model yet');
    const walk = screen.getByTestId('sample-walkthrough');
    expect(walk).toHaveAttribute('data-sample', 'ripe');
    expect(within(walk).getByTestId('walkthrough-model')).toHaveTextContent('refuses to answer');
    expect(within(walk).getByTestId('walkthrough-preprocess')).toHaveTextContent('224 × 224 pixels, a default model input size (no model is loaded)');
    expect(within(walk).getByTestId('sample-drawn-as')).toHaveTextContent('Drawn as: Ripe, stage 3 of 4 (ready to eat). That is the label the illustration was made with');
    expect(within(walk).getByTestId('sample-simulation-link')).toHaveAttribute('href', './?mode=simulation&sample=ripe');
    expect(screen.getByTestId('analysis-outcome')).toHaveAttribute('data-status', 'unavailable');
  });

  it('analyses a sample straight away even when auto-analyse is off', async () => {
    localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ autoAnalyse: false }));
    const user = userEvent.setup();
    render(<App mode="local" mediaDevices={null} loadModel={noModel} support={() => 'ok'} sampleFile={fakeSample()} />);
    await openSettingsSamples(user);
    await user.click(screen.getByRole('button', { name: /^Try sample: Firm\./ }));
    expect(await screen.findByTestId('analysis-outcome')).toHaveAttribute('data-status', 'unavailable');
  });

  it('draws and labels a sample preview at the loaded model’s actual dimensions', async () => {
    const metadata = testMetadata();
    metadata.input = { ...metadata.input, width: 96, height: 64 };
    const loadModel = async (): Promise<LoadResult> => ({
      ok: true,
      adapter: {
        metadata,
        executor: 'worker',
        analyze: async () => ({ status: 'error', reason: 'inference-failed', detail: 'test' }),
        dispose: async () => undefined,
      },
    });
    render(<App mode="simulation" mediaDevices={null} loadModel={loadModel} initialSample="ripe" sampleFile={fakeSample()} />);
    const step = await screen.findByTestId('walkthrough-preprocess');
    const canvas = within(step).getByRole('img', { name: 'The 96 by 64 pixel model input' });
    expect(canvas).toHaveAttribute('width', '96');
    expect(canvas).toHaveAttribute('height', '64');
    expect(step).toHaveTextContent('96 × 64 pixels, the loaded model’s input size');
  });

  it('never offers to log a drawn sample as field-test data', async () => {
    localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ fieldMode: true }));
    const user = userEvent.setup();
    render(<App mode="local" mediaDevices={null} loadModel={noModel} support={() => 'ok'} sampleFile={fakeSample()} />);
    await openSettingsSamples(user);
    await user.click(screen.getByRole('button', { name: /^Try sample: Breaking\./ }));
    await screen.findByTestId('sample-walkthrough');
    expect(screen.queryByTestId('field-log-bar')).toBeNull();
    expect(screen.queryByLabelText(/Fruit ID/)).toBeNull();
  });

  it('opens straight into a sample from a ?sample= link', async () => {
    const sampleFile = fakeSample();
    render(<App mode="local" mediaDevices={null} loadModel={noModel} support={() => 'ok'} sampleFile={sampleFile} initialSample="dim-off-centre" />);
    expect(await screen.findByTestId('sample-walkthrough')).toHaveAttribute('data-sample', 'dim-off-centre');
    expect(sampleFile).toHaveBeenCalledTimes(1);
  });
});

describe('App camera handling', () => {
  it('permission denied → camera unavailable, offers upload', async () => {
    const gum = vi.fn(() => Promise.reject(new DOMException('denied', 'NotAllowedError')));
    const { user } = setup({ getUserMedia: gum });
    await user.click(screen.getByRole('button', { name: 'Scan an avocado' }));
    const panel = await screen.findByTestId('camera-unavailable');
    expect(panel).toHaveAttribute('data-reason', 'permission-denied');
    expect(screen.getByRole('button', { name: 'Upload a photo instead' })).toBeInTheDocument();
  });

  it('unsupported browser → camera unavailable without calling getUserMedia', async () => {
    const gum = vi.fn();
    const user = userEvent.setup();
    render(<App mode="local" mediaDevices={{ getUserMedia: gum }} loadModel={noModel} support={() => 'unsupported'} />);
    await user.click(screen.getByRole('button', { name: 'Scan an avocado' }));
    expect(await screen.findByTestId('camera-unavailable')).toHaveAttribute('data-reason', 'unsupported');
    expect(gum).not.toHaveBeenCalled();
  });

  it('stops tracks when cancelled, when switching to upload, and on unmount', async () => {
    const streams: ReturnType<typeof fakeStream>[] = [];
    const gum = vi.fn(async () => {
      const s = fakeStream();
      streams.push(s);
      return s.stream;
    });
    const { user, unmount } = setup({ getUserMedia: gum });

    await user.click(screen.getByRole('button', { name: 'Scan an avocado' }));
    await screen.findByRole('button', { name: 'Capture photo' });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(streams[0]!.track.stop).toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Scan an avocado' }));
    await screen.findByRole('button', { name: 'Capture photo' });
    await user.upload(screen.getByTestId('file-input'), jpeg());
    expect(streams[1]!.track.stop).toHaveBeenCalled();

    await user.click(await screen.findByRole('button', { name: 'New scan' }));
    await user.click(screen.getByRole('button', { name: 'Scan an avocado' }));
    await screen.findByRole('button', { name: 'Capture photo' });
    unmount();
    expect(streams[2]!.track.stop).toHaveBeenCalled();
    expect(streams.filter((s) => s.track.readyState === 'live')).toHaveLength(0);
  });

  it('a double click opens a single camera session', async () => {
    let resolve!: (s: MediaStream) => void;
    const gum = vi.fn(() => new Promise<MediaStream>((r) => (resolve = r)));
    const { user } = setup({ getUserMedia: gum });
    await user.dblClick(screen.getByRole('button', { name: 'Scan an avocado' }));
    expect(gum).toHaveBeenCalledTimes(1);
    const s = fakeStream();
    await act(async () => resolve(s.stream));
    expect(await screen.findByRole('button', { name: 'Capture photo' })).toBeInTheDocument();
  });

  it('a stream granted after Cancel is stopped immediately', async () => {
    let resolve!: (s: MediaStream) => void;
    const gum = vi.fn(() => new Promise<MediaStream>((r) => (resolve = r)));
    const { user } = setup({ getUserMedia: gum });
    await user.click(screen.getByRole('button', { name: 'Scan an avocado' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    const late = fakeStream();
    await act(async () => resolve(late.stream));
    await waitFor(() => expect(late.track.stop).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Scan an avocado' })).toBeInTheDocument();
  });
});

describe('App phone scanner layer', () => {
  // Phone width: only the fullscreen scanner query matches (never desktop).
  beforeEach(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === FULLSCREEN_SCANNER_QUERY,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const liveCamera = () => vi.fn(async () => fakeStream().stream);

  it('is a modal dialog: focus moves in, the page behind is inert and does not scroll', async () => {
    const { user } = setup({ getUserMedia: liveCamera() });
    await user.click(screen.getByRole('button', { name: 'Scan an avocado' }));
    const scanner = await screen.findByRole('dialog', { name: 'Camera' });
    expect(scanner).toHaveAttribute('aria-modal', 'true');
    expect(document.activeElement).toBe(scanner);
    expect(document.documentElement).toHaveClass('scanner-open');
    expect(document.querySelector('header')).toHaveAttribute('inert');
    expect(document.querySelector('footer')).toHaveAttribute('inert');
    expect(screen.getByTestId('settings-sheet')).not.toHaveAttribute('inert');
  });

  it('Escape cancels, stops the camera and returns focus to Scan an avocado', async () => {
    const streams: ReturnType<typeof fakeStream>[] = [];
    const gum = vi.fn(async () => {
      const s = fakeStream();
      streams.push(s);
      return s.stream;
    });
    const { user } = setup({ getUserMedia: gum });
    await user.click(screen.getByRole('button', { name: 'Scan an avocado' }));
    await screen.findByRole('dialog', { name: 'Camera' });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Camera' })).toBeNull();
    expect(streams[0]!.track.stop).toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Scan an avocado' }));
    expect(document.documentElement).not.toHaveClass('scanner-open');
    expect(document.querySelector('header')).not.toHaveAttribute('inert');
  });

  it('Escape closes an open settings sheet first, not the scanner', async () => {
    const { user } = setup({ getUserMedia: liveCamera() });
    await user.click(screen.getByRole('button', { name: 'Scan an avocado' }));
    const scanner = await screen.findByRole('dialog', { name: 'Camera' });
    await user.click(within(scanner).getByRole('button', { name: 'Settings' }));
    expect(screen.getByTestId('settings-sheet')).toHaveAttribute('open');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Camera' })).toBeInTheDocument();
  });

  it('upload from the scanner still works, and focus lands on the answer', async () => {
    const { user } = setup({ getUserMedia: liveCamera() });
    await user.click(screen.getByRole('button', { name: 'Scan an avocado' }));
    await screen.findByRole('dialog', { name: 'Camera' });
    await user.upload(screen.getByTestId('file-input'), jpeg());
    await screen.findByTestId('analysis-outcome');
    expect(document.activeElement).toBe(screen.getByTestId('shopper-headline'));
    expect(document.querySelector('header')).not.toHaveAttribute('inert');
  });
});

describe('App journey clarity (UX)', () => {
  it('first run without a validated model says so before any scan', async () => {
    setup();
    expect(await screen.findByTestId('model-notice')).toHaveTextContent('No validated ripeness model is available yet');
  });

  it('no model notice is not shown in simulation mode, which has its own banner', async () => {
    render(<App mode="simulation" mediaDevices={null} loadModel={noModel} support={() => 'ok'} />);
    expect(await screen.findByTestId('mode-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('model-notice')).toBeNull();
  });

  it('a result offers New scan as primary and Adjust crop as secondary action', async () => {
    const { user } = setup();
    await user.upload(screen.getByTestId('file-input'), jpeg());
    await screen.findByTestId('analysis-outcome');
    expect(screen.getByTestId('hand-check-tip')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Adjust crop' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'New scan' }));
    expect(screen.getByRole('button', { name: 'Scan an avocado' })).toBeInTheDocument();
  });

  it('an unreadable upload names the problem and offers another photo', async () => {
    const { user } = setup();
    await user.upload(screen.getByTestId('file-input'), new File([], 'empty.jpg', { type: 'image/jpeg' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t read that photo');
    expect(alert).toHaveTextContent('empty (0 bytes)');
    expect(screen.getByRole('button', { name: 'Choose another photo' })).toBeInTheDocument();
    expect(screen.queryByText('Something went wrong')).toBeNull();
  });

  it('field test logs the firmness answer chosen before saving, then locks the inputs', async () => {
    localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ fieldMode: true }));
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(new Blob(['x'], { type: 'image/jpeg' })));
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const { user } = setup();
    await user.upload(screen.getByTestId('file-input'), jpeg());
    await screen.findByTestId('analysis-outcome');
    expect(screen.getByRole('radio', { name: 'Not checked' })).toBeChecked();
    await user.type(screen.getByLabelText(/Fruit ID/), 'B12');
    await user.click(screen.getByRole('radio', { name: 'Slight give' }));
    await user.click(screen.getByRole('button', { name: 'Log + save photo' }));
    expect(await screen.findByText(/^Logged/)).toBeInTheDocument();
    const stored = JSON.parse(localStorage.getItem('ripecheck.fieldlog.v1')!);
    expect(stored[0]).toMatchObject({ fruit_id: 'B12', firmness_answer: 'slight-give', view_index: 1 });
    expect(screen.getByRole('radio', { name: 'Soft' })).toBeDisabled();
    expect(screen.getByLabelText(/Fruit ID/)).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Saved' })).toBeDisabled();
  });

  it('firmness choices are native radios, so arrow keys move the selection', async () => {
    localStorage.setItem('ripecheck.settings.v1', JSON.stringify({ fieldMode: true }));
    const { user } = setup();
    await user.upload(screen.getByTestId('file-input'), jpeg());
    await screen.findByTestId('analysis-outcome');
    screen.getByRole('radio', { name: 'Not checked' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Firm' })).toBeChecked();
  });
});
