import React, { useState } from 'react';
import {
  RotateCcw,
  Sliders,
  Grid,
  Palette,
  Zap,
  ChevronDown,
  ChevronRight,
  HelpCircle,
  BookmarkPlus,
  X,
  Image as ImageIcon,
  Radio,
} from 'lucide-react';
import {
  BaseToneParams,
  ChannelSource,
  DEFAULT_BASE_TONE,
  DEFAULT_EFFECTS,
  EffectLayer,
  EffectParams,
  NoiseMode,
  PixelMode,
  Preset,
} from '../types';

interface RightPanelProps {
  layer: EffectLayer | undefined; // undefined when Base Photo is selected
  baseTone: BaseToneParams;
  onUpdateBaseTone: (patch: Partial<BaseToneParams>) => void;
  presets: Preset[];
  onUpdateEffects: (patch: Partial<EffectParams>) => void;
  onApplyPreset: (preset: Preset) => void;
  onSaveCustomPreset: (name: string) => void;
  onDeleteCustomPreset: (id: string) => void;
}

const CHANNEL_OPTIONS: Array<{ value: ChannelSource; label: string }> = [
  { value: 'R', label: 'Red (R)' },
  { value: 'G', label: 'Green (G)' },
  { value: 'B', label: 'Blue (B)' },
  { value: 'invR', label: '1 − R (Cyan)' },
  { value: 'invG', label: '1 − G (Mag)' },
  { value: 'invB', label: '1 − B (Yel)' },
  { value: 'luma', label: 'Luminance' },
];

const QUICK_PALETTES: Array<{ name: string; s: string; m: string; h: string }> = [
  { name: 'Aerochrome', s: '#05081f', m: '#ff006e', h: '#00f5d4' },
  { name: 'Acid Volt', s: '#08001c', m: '#7209b7', h: '#ccff00' },
  { name: 'Thermal', s: '#03045e', m: '#ff2a54', h: '#f9f871' },
  { name: 'Cross-Film', s: '#001d29', m: '#ff6b00', h: '#72efdd' },
];

export const RightPanel: React.FC<RightPanelProps> = ({
  layer,
  baseTone,
  onUpdateBaseTone,
  presets,
  onUpdateEffects,
  onApplyPreset,
  onSaveCustomPreset,
  onDeleteCustomPreset,
}) => {
  // Collapsible section states (secondary panels collapsed by default to reduce clutter)
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    presets: true,
    rgb: true,
    pixel: false,
    noise: false,
    map: false,
    tone: false,
  });
  const [showSaveForm, setShowSaveForm] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState('');
  const [openHelp, setOpenHelp] = useState<string | null>(null);

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleHelp = (key: string) => {
    setOpenHelp((prev) => (prev === key ? null : key));
    setOpenSections((prev) => ({ ...prev, [key]: true }));
  };

  // Base Photo Tone & Vibrance Inspector when Base Photo is selected
  if (!layer) {
    return (
      <aside className="side-panel right">
        <div className="panel-section">
          <div className="section-header">
            <span className="section-title">
              <ImageIcon size={12} /> Base Photo — Tone &amp; Vibrance
            </span>
            <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
              <button
                className={`help-btn ${openHelp === 'base' ? 'active' : ''}`}
                onClick={() => toggleHelp('base')}
                title="About Base Photo adjustments"
              >
                <HelpCircle size={12} />
              </button>
              <button
                className="btn xs"
                onClick={() => onUpdateBaseTone({ ...DEFAULT_BASE_TONE })}
                title="Reset base photo adjustments"
              >
                <RotateCcw size={11} /> Reset
              </button>
            </div>
          </div>

          {openHelp === 'base' && (
            <div className="help-box">
              <strong>Base Photo Grade:</strong> Adjusts the underlying photograph itself before any masked shader layers are applied. <strong>Vibrance</strong> boosts muted colors without oversaturating already vivid tones.
            </div>
          )}

          <div className="control-row">
            <div className="control-label">
              <span>Vibrance</span>
              <span className="control-val">
                {baseTone.vibrance >= 0
                  ? `+${Math.round(baseTone.vibrance * 100)}%`
                  : `${Math.round(baseTone.vibrance * 100)}%`}
              </span>
            </div>
            <input
              type="range"
              min={-1}
              max={1.5}
              step={0.02}
              value={baseTone.vibrance}
              onChange={(e) => onUpdateBaseTone({ vibrance: Number(e.target.value) })}
            />
          </div>

          <div className="control-row">
            <div className="control-label">
              <span>Vividness / Saturation</span>
              <span className="control-val">{Math.round(baseTone.saturation * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={2.5}
              step={0.02}
              value={baseTone.saturation}
              onChange={(e) => onUpdateBaseTone({ saturation: Number(e.target.value) })}
            />
          </div>

          <div className="control-row">
            <div className="control-label">
              <span>Contrast</span>
              <span className="control-val">{baseTone.contrast.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.3}
              max={2.5}
              step={0.02}
              value={baseTone.contrast}
              onChange={(e) => onUpdateBaseTone({ contrast: Number(e.target.value) })}
            />
          </div>

          <div className="control-row">
            <div className="control-label">
              <span>Exposure</span>
              <span className="control-val">
                {baseTone.exposure >= 0
                  ? `+${baseTone.exposure.toFixed(2)}`
                  : baseTone.exposure.toFixed(2)}{' '}
                EV
              </span>
            </div>
            <input
              type="range"
              min={-1.5}
              max={1.5}
              step={0.05}
              value={baseTone.exposure}
              onChange={(e) => onUpdateBaseTone({ exposure: Number(e.target.value) })}
            />
          </div>

          <div className="control-row">
            <div className="control-label">
              <span>Warmth / Temperature</span>
              <span className="control-val">
                {baseTone.warmth >= 0
                  ? `+${Math.round(baseTone.warmth * 100)}`
                  : Math.round(baseTone.warmth * 100)}
              </span>
            </div>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.02}
              value={baseTone.warmth}
              onChange={(e) => onUpdateBaseTone({ warmth: Number(e.target.value) })}
            />
          </div>

          <div className="control-row">
            <div className="control-label">
              <span>Hue Shift</span>
              <span className="control-val">{baseTone.hueShift}°</span>
            </div>
            <input
              type="range"
              min={-180}
              max={180}
              step={1}
              value={baseTone.hueShift}
              onChange={(e) => onUpdateBaseTone({ hueShift: Number(e.target.value) })}
            />
          </div>
        </div>
      </aside>
    );
  }

  const fx = layer.effects;
  const allInverted = fx.invertR && fx.invertG && fx.invertB;

  const hasRgbActive =
    fx.invertR ||
    fx.invertG ||
    fx.invertB ||
    fx.channelR !== 'R' ||
    fx.channelG !== 'G' ||
    fx.channelB !== 'B' ||
    fx.rgbShift > 0 ||
    fx.solarize > 0.01;
  const hasPixelActive = fx.pixelMode !== 'none';
  const hasNoiseActive = (fx.noiseMode ?? 'none') !== 'none' && (fx.noiseAmount ?? 0) > 0.01;
  const hasMapActive = fx.gradientMapAmount > 0.01;
  const hasToneActive =
    Math.abs(fx.contrast - 1) > 0.02 ||
    Math.abs(fx.saturation - 1) > 0.02 ||
    Math.abs(fx.vibrance ?? 0) > 0.02 ||
    Math.abs(fx.exposure) > 0.02 ||
    Math.abs(fx.hueShift) > 0.5 ||
    fx.posterize >= 2 ||
    fx.grain > 0.01;

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = presetNameInput.trim();
    if (!trimmed) return;
    onSaveCustomPreset(trimmed);
    setPresetNameInput('');
    setShowSaveForm(false);
    setOpenSections((prev) => ({ ...prev, presets: true }));
  };

  const pixelModes: Array<{ id: PixelMode; label: string }> = [
    { id: 'none', label: 'Off' },
    { id: 'square', label: 'Mosaic' },
    { id: 'hex', label: 'Hex' },
    { id: 'scanline', label: 'Scan' },
    { id: 'dither', label: 'Dither' },
  ];

  const noiseModes: Array<{ id: NoiseMode; label: string }> = [
    { id: 'none', label: 'Off' },
    { id: 'film', label: 'Film' },
    { id: 'chroma', label: 'Chroma' },
    { id: 'perlin', label: 'Perlin' },
    { id: 'static', label: 'Static' },
  ];

  return (
    <aside className="side-panel right">
      {/* Collapsible Presets + Save Custom */}
      <div className="panel-section">
        <div
          className="section-header"
          style={{ marginBottom: openSections.presets || showSaveForm ? 10 : 0 }}
        >
          <button
            className="collapse-toggle"
            onClick={() => toggleSection('presets')}
            title={openSections.presets ? 'Collapse presets' : 'Expand presets'}
          >
            {openSections.presets ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <Zap size={12} /> Presets ({presets.length})
          </button>

          <div style={{ display: 'flex', gap: 4 }}>
            <button
              className={`btn xs ${showSaveForm ? 'active' : ''}`}
              onClick={() => {
                setShowSaveForm((v) => !v);
                setOpenSections((prev) => ({ ...prev, presets: true }));
              }}
              title="Save current layer shader modifications as a new preset"
            >
              <BookmarkPlus size={11} /> Save
            </button>
            <button
              className="btn xs"
              onClick={() => onUpdateEffects({ ...DEFAULT_EFFECTS })}
              title="Reset all shader effects on this layer"
            >
              <RotateCcw size={11} />
            </button>
          </div>
        </div>

        {showSaveForm && (
          <form className="save-preset-row" onSubmit={handleSaveSubmit}>
            <input
              type="text"
              className="text-input"
              placeholder="Preset name..."
              value={presetNameInput}
              onChange={(e) => setPresetNameInput(e.target.value)}
              autoFocus
            />
            <button type="submit" className="btn xs active" disabled={!presetNameInput.trim()}>
              Add
            </button>
          </form>
        )}

        {openSections.presets && (
          <div className="preset-grid">
            {presets.map((p) => (
              <div key={p.id} className="preset-card-wrap">
                <button
                  className="preset-card"
                  style={{ width: '100%' }}
                  onClick={() => onApplyPreset(p)}
                  title={p.tagline}
                >
                  <div
                    className="preset-swatch"
                    style={{
                      background: `linear-gradient(90deg, ${p.swatch[0]}, ${p.swatch[1]}, ${p.swatch[2]})`,
                    }}
                  />
                  <span className="preset-name">{p.name}</span>
                </button>
                {p.isCustom && (
                  <button
                    className="preset-del-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteCustomPreset(p.id);
                    }}
                    title="Delete custom preset"
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Collapsible RGB Negative & Channel Matrix */}
      <div className="panel-section">
        <div className="section-header" style={{ marginBottom: openSections.rgb ? 10 : 0 }}>
          <button className="collapse-toggle" onClick={() => toggleSection('rgb')}>
            {openSections.rgb ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            RGB Negative &amp; Channels
            {hasRgbActive && <span className="active-dot" />}
          </button>
          <button
            className={`help-btn ${openHelp === 'rgb' ? 'active' : ''}`}
            onClick={() => toggleHelp('rgb')}
            title="How RGB Negative & Channels work"
          >
            <HelpCircle size={12} />
          </button>
        </div>

        {openSections.rgb && (
          <>
            {openHelp === 'rgb' && (
              <div className="help-box">
                <strong>How RGB Negative &amp; Channels work:</strong>
                <ul>
                  <li>
                    <strong>INV R / G / B</strong> flips individual color channels (`1 − value`). Flipping 1 or 2 channels produces vivid cyan, magenta, or acid-yellow film negatives.
                  </li>
                  <li>
                    <strong>OUT R / G / B</strong> routes any source channel to another — e.g. <em>Green → Red</em> creates infrared Aerochrome film tones.
                  </li>
                  <li>
                    <strong>RGB Chromatic Split</strong> offsets Red and Blue along the Split Angle for prismatic film edges.
                  </li>
                  <li>
                    <strong>Sabattier Solarize</strong> folds bright and dark tones around a threshold for metallic darkroom film reversal.
                  </li>
                </ul>
              </div>
            )}

            <div className="rgb-pills">
              <button
                className={`rgb-pill ${fx.invertR ? 'on-r' : ''}`}
                onClick={() => onUpdateEffects({ invertR: !fx.invertR })}
              >
                INV R
              </button>
              <button
                className={`rgb-pill ${fx.invertG ? 'on-g' : ''}`}
                onClick={() => onUpdateEffects({ invertG: !fx.invertG })}
              >
                INV G
              </button>
              <button
                className={`rgb-pill ${fx.invertB ? 'on-b' : ''}`}
                onClick={() => onUpdateEffects({ invertB: !fx.invertB })}
              >
                INV B
              </button>
              <button
                className={`rgb-pill ${allInverted ? 'on-r' : ''}`}
                onClick={() =>
                  onUpdateEffects({
                    invertR: !allInverted,
                    invertG: !allInverted,
                    invertB: !allInverted,
                  })
                }
              >
                ALL
              </button>
            </div>

            <div className="swizzle-grid">
              <div className="swizzle-item">
                <label>OUT R</label>
                <select
                  className="select-input"
                  value={fx.channelR}
                  onChange={(e) => onUpdateEffects({ channelR: e.target.value as ChannelSource })}
                >
                  {CHANNEL_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="swizzle-item">
                <label>OUT G</label>
                <select
                  className="select-input"
                  value={fx.channelG}
                  onChange={(e) => onUpdateEffects({ channelG: e.target.value as ChannelSource })}
                >
                  {CHANNEL_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="swizzle-item">
                <label>OUT B</label>
                <select
                  className="select-input"
                  value={fx.channelB}
                  onChange={(e) => onUpdateEffects({ channelB: e.target.value as ChannelSource })}
                >
                  {CHANNEL_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>RGB Chromatic Split</span>
                <span className="control-val">{fx.rgbShift}px</span>
              </div>
              <input
                type="range"
                min={0}
                max={60}
                step={1}
                value={fx.rgbShift}
                onChange={(e) => onUpdateEffects({ rgbShift: Number(e.target.value) })}
              />
            </div>

            {fx.rgbShift > 0 && (
              <div className="control-row">
                <div className="control-label">
                  <span>Split Angle</span>
                  <span className="control-val">{fx.rgbShiftAngle}°</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={360}
                  step={1}
                  value={fx.rgbShiftAngle}
                  onChange={(e) => onUpdateEffects({ rgbShiftAngle: Number(e.target.value) })}
                />
              </div>
            )}

            <div className="control-row">
              <div className="control-label">
                <span>Sabattier Solarize</span>
                <span className="control-val">{Math.round(fx.solarize * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={fx.solarize}
                onChange={(e) => onUpdateEffects({ solarize: Number(e.target.value) })}
              />
            </div>

            {fx.solarize > 0.01 && (
              <div className="control-row">
                <div className="control-label">
                  <span>Solarize Threshold</span>
                  <span className="control-val">{Math.round(fx.solarizeThreshold * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={0.9}
                  step={0.01}
                  value={fx.solarizeThreshold}
                  onChange={(e) => onUpdateEffects({ solarizeThreshold: Number(e.target.value) })}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* Collapsible Pixelation & Geometry Shader */}
      <div className="panel-section">
        <div className="section-header" style={{ marginBottom: openSections.pixel ? 10 : 0 }}>
          <button className="collapse-toggle" onClick={() => toggleSection('pixel')}>
            {openSections.pixel ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <Grid size={12} /> Pixelation &amp; Dither
            {hasPixelActive && <span className="active-dot" />}
          </button>
          <button
            className={`help-btn ${openHelp === 'pixel' ? 'active' : ''}`}
            onClick={() => toggleHelp('pixel')}
            title="How Pixelation & Dither modes work"
          >
            <HelpCircle size={12} />
          </button>
        </div>

        {openSections.pixel && (
          <>
            {openHelp === 'pixel' && (
              <div className="help-box">
                <strong>Pixelation Shaders:</strong> Quantizes the image grid before color processing. Try <strong>Hex</strong> for honeycomb mosaic cells, <strong>Scan</strong> for CRT strips, or <strong>Dither</strong> for ordered 4×4 Bayer halftone patterns.
              </div>
            )}

            <div className="control-row">
              <div className="segmented">
                {pixelModes.map((pm) => (
                  <button
                    key={pm.id}
                    className={fx.pixelMode === pm.id ? 'active' : ''}
                    onClick={() => onUpdateEffects({ pixelMode: pm.id })}
                  >
                    {pm.label}
                  </button>
                ))}
              </div>
            </div>

            {fx.pixelMode !== 'none' && (
              <div className="control-row">
                <div className="control-label">
                  <span>Block / Cell Size</span>
                  <span className="control-val">{fx.pixelSize}px</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={96}
                  step={1}
                  value={fx.pixelSize}
                  onChange={(e) => onUpdateEffects({ pixelSize: Number(e.target.value) })}
                />
              </div>
            )}

            {fx.pixelMode === 'dither' && (
              <div className="control-row">
                <div className="control-label">
                  <span>Dither Intensity</span>
                  <span className="control-val">{Math.round(fx.ditherStrength * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={fx.ditherStrength}
                  onChange={(e) => onUpdateEffects({ ditherStrength: Number(e.target.value) })}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* NEW Collapsible Noise & Texture Shader */}
      <div className="panel-section">
        <div className="section-header" style={{ marginBottom: openSections.noise ? 10 : 0 }}>
          <button className="collapse-toggle" onClick={() => toggleSection('noise')}>
            {openSections.noise ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <Radio size={12} /> Noise &amp; Texture
            {hasNoiseActive && <span className="active-dot" />}
          </button>
          <button
            className={`help-btn ${openHelp === 'noise' ? 'active' : ''}`}
            onClick={() => toggleHelp('noise')}
            title="How Noise & Texture shader works"
          >
            <HelpCircle size={12} />
          </button>
        </div>

        {openSections.noise && (
          <>
            {openHelp === 'noise' && (
              <div className="help-box">
                <strong>Noise Shader:</strong> Generates real-time GPU noise over the masked region: <strong>Film</strong> (analog grain), <strong>Chroma</strong> (vivid RGB color noise), <strong>Perlin</strong> (organic cloud wash), and <strong>Static</strong> (harsh TV snow).
              </div>
            )}

            <div className="control-row">
              <div className="segmented">
                {noiseModes.map((nm) => (
                  <button
                    key={nm.id}
                    className={(fx.noiseMode ?? 'none') === nm.id ? 'active' : ''}
                    onClick={() => onUpdateEffects({ noiseMode: nm.id })}
                  >
                    {nm.label}
                  </button>
                ))}
              </div>
            </div>

            {(fx.noiseMode ?? 'none') !== 'none' && (
              <>
                <div className="control-row">
                  <div className="control-label">
                    <span>Noise Intensity</span>
                    <span className="control-val">{Math.round((fx.noiseAmount ?? 0.35) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={fx.noiseAmount ?? 0.35}
                    onChange={(e) => onUpdateEffects({ noiseAmount: Number(e.target.value) })}
                  />
                </div>

                <div className="control-row">
                  <div className="control-label">
                    <span>Noise Scale</span>
                    <span className="control-val">{(fx.noiseScale ?? 2).toFixed(1)}×</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={24}
                    step={0.5}
                    value={fx.noiseScale ?? 2}
                    onChange={(e) => onUpdateEffects({ noiseScale: Number(e.target.value) })}
                  />
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* Collapsible Multi-Color Film Gradient Map */}
      <div className="panel-section">
        <div className="section-header" style={{ marginBottom: openSections.map ? 10 : 0 }}>
          <button className="collapse-toggle" onClick={() => toggleSection('map')}>
            {openSections.map ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <Palette size={12} /> Multi-Color Film Map
            {hasMapActive && <span className="active-dot" />}
          </button>
          <button
            className={`help-btn ${openHelp === 'map' ? 'active' : ''}`}
            onClick={() => toggleHelp('map')}
            title="How Multi-Color Film Map works"
          >
            <HelpCircle size={12} />
          </button>
        </div>

        {openSections.map && (
          <>
            {openHelp === 'map' && (
              <div className="help-box">
                <strong>Film Palette Map:</strong> Remaps shadows, midtones, and highlights to 3 custom colors. Combine a 30–60% mix with <strong>INV R/B</strong> and <strong>Difference</strong> blend mode for vivid multi-color negative composites.
              </div>
            )}

            <div className="control-row">
              <div className="control-label">
                <span>Palette Mix</span>
                <span className="control-val">{Math.round(fx.gradientMapAmount * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={fx.gradientMapAmount}
                onChange={(e) => onUpdateEffects({ gradientMapAmount: Number(e.target.value) })}
              />
            </div>

            <div className="color-triad">
              <div className="color-chip">
                <span>Shadow</span>
                <input
                  type="color"
                  value={fx.colorShadow}
                  onChange={(e) => onUpdateEffects({ colorShadow: e.target.value })}
                />
              </div>
              <div className="color-chip">
                <span>Midtone</span>
                <input
                  type="color"
                  value={fx.colorMid}
                  onChange={(e) => onUpdateEffects({ colorMid: e.target.value })}
                />
              </div>
              <div className="color-chip">
                <span>Highlight</span>
                <input
                  type="color"
                  value={fx.colorHighlight}
                  onChange={(e) => onUpdateEffects({ colorHighlight: e.target.value })}
                />
              </div>
            </div>

            <div className="btn-row" style={{ marginTop: 8 }}>
              {QUICK_PALETTES.map((qp) => (
                <button
                  key={qp.name}
                  className="btn xs"
                  onClick={() =>
                    onUpdateEffects({
                      gradientMapAmount: Math.max(fx.gradientMapAmount, 0.75),
                      colorShadow: qp.s,
                      colorMid: qp.m,
                      colorHighlight: qp.h,
                    })
                  }
                >
                  {qp.name}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Collapsible Vivid Tone & Contrast */}
      <div className="panel-section">
        <div className="section-header" style={{ marginBottom: openSections.tone ? 10 : 0 }}>
          <button className="collapse-toggle" onClick={() => toggleSection('tone')}>
            {openSections.tone ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <Sliders size={12} /> Vivid Tone &amp; Contrast
            {hasToneActive && <span className="active-dot" />}
          </button>
          <button
            className={`help-btn ${openHelp === 'tone' ? 'active' : ''}`}
            onClick={() => toggleHelp('tone')}
            title="How Vivid Tone & Contrast works"
          >
            <HelpCircle size={12} />
          </button>
        </div>

        {openSections.tone && (
          <>
            {openHelp === 'tone' && (
              <div className="help-box">
                <strong>Tone &amp; Contrast:</strong> Adjusts this layer's contrast, vibrance, saturation, hue, posterize bands, and film grain. Click <strong>Base Photo</strong> at the bottom of the Layers panel to grade the base image itself.
              </div>
            )}

            <div className="control-row">
              <div className="control-label">
                <span>Vibrance</span>
                <span className="control-val">
                  {(fx.vibrance ?? 0) >= 0
                    ? `+${Math.round((fx.vibrance ?? 0) * 100)}%`
                    : `${Math.round((fx.vibrance ?? 0) * 100)}%`}
                </span>
              </div>
              <input
                type="range"
                min={-1}
                max={1.5}
                step={0.02}
                value={fx.vibrance ?? 0}
                onChange={(e) => onUpdateEffects({ vibrance: Number(e.target.value) })}
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Contrast</span>
                <span className="control-val">{fx.contrast.toFixed(2)}×</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={3.0}
                step={0.02}
                value={fx.contrast}
                onChange={(e) => onUpdateEffects({ contrast: Number(e.target.value) })}
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Vividness / Saturation</span>
                <span className="control-val">{Math.round(fx.saturation * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={3.0}
                step={0.02}
                value={fx.saturation}
                onChange={(e) => onUpdateEffects({ saturation: Number(e.target.value) })}
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Hue Shift</span>
                <span className="control-val">{fx.hueShift}°</span>
              </div>
              <input
                type="range"
                min={-180}
                max={180}
                step={1}
                value={fx.hueShift}
                onChange={(e) => onUpdateEffects({ hueShift: Number(e.target.value) })}
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Exposure</span>
                <span className="control-val">
                  {fx.exposure >= 0 ? `+${fx.exposure.toFixed(2)}` : fx.exposure.toFixed(2)} EV
                </span>
              </div>
              <input
                type="range"
                min={-1.5}
                max={1.5}
                step={0.05}
                value={fx.exposure}
                onChange={(e) => onUpdateEffects({ exposure: Number(e.target.value) })}
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Posterize Levels</span>
                <span className="control-val">{fx.posterize < 2 ? 'Off' : `${fx.posterize}`}</span>
              </div>
              <input
                type="range"
                min={0}
                max={16}
                step={1}
                value={fx.posterize}
                onChange={(e) => onUpdateEffects({ posterize: Number(e.target.value) })}
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Film Grain</span>
                <span className="control-val">{Math.round(fx.grain * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.45}
                step={0.01}
                value={fx.grain}
                onChange={(e) => onUpdateEffects({ grain: Number(e.target.value) })}
              />
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
