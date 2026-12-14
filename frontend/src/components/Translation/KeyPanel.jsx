import React from 'react';
import { Button, Checkbox, FormControl, FormControlLabel, FormLabel, MenuItem, Select, TextField } from '@mui/material';
import { useModelAccess } from '../../contexts/ModelAccessContext';
import { notListed } from '../../services/modelAccess';

/** The public notice, word for word from the epic 08 shared design (owner answer Q4). */
export const PUBLIC_NOTICE = 'Public demo: do not upload private files. Files are translated in memory and not stored.';

/**
 * The "Model" list (epic 6.1): the provider's models for the visitor's own key, the
 * default pre-selected and marked "(recommended)", and a free-text "other model" field
 * that wins when filled. When the list cannot be had, the free-text field alone, with
 * the default when left empty. Never shown with a demo code: it uses the server's model.
 */
const ModelPicker = ({ providerLabel }) => {
  const { modelList, listModel, otherModel, setListModel, setOtherModel } = useModelAccess();
  if (modelList.status === 'idle') return null;
  if (modelList.status === 'loading') {
    return <p className="m-0 text-sm text-ink-muted">Loading {providerLabel}'s model list…</p>;
  }

  const typed = otherModel.trim();
  const unlisted = modelList.status === 'ready' && typed && !modelList.models.includes(typed);
  const recommended = (id) => (id === modelList.default ? `${id} (recommended)` : id);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-start">
        {modelList.status === 'ready' && (
          <FormControl size="small" sx={{ minWidth: 260, gap: 0.5, '& .MuiOutlinedInput-root': { height: 42 } }}>
            <FormLabel id="model-name-label">Model</FormLabel>
            <Select
              labelId="model-name-label"
              id="model-name-selector"
              value={listModel}
              onChange={(e) => setListModel(e.target.value)}
            >
              {modelList.models.map((id) => (
                <MenuItem key={id} value={id}>{recommended(id)}</MenuItem>
              ))}
            </Select>
          </FormControl>
        )}
        <TextField
          id="model-other-input"
          label="Other model"
          size="small"
          value={otherModel}
          onChange={(e) => setOtherModel(e.target.value)}
          autoComplete="off"
          error={Boolean(unlisted)}
          helperText={unlisted ? notListed(typed, providerLabel) : 'Type a model the list does not show; it is used instead.'}
          className="md:flex-1"
          sx={{ minWidth: 260, alignSelf: { md: 'flex-end' } }}
        />
      </div>
      {modelList.status === 'unavailable' && (
        <p className="m-0 text-sm text-ink-muted">
          {modelList.error}
          {modelList.default && ` Type a model, or leave the field empty for ${modelList.default} (recommended).`}
        </p>
      )}
      {modelList.note && <p className="m-0 text-sm text-ink-muted">{modelList.note}</p>}
    </div>
  );
};

/**
 * The key panel of the shared design: a preset dropdown, the visitor's key or demo code,
 * a remember box and a clear button. It appears only when the server says it is a public
 * demo (`GET /v1/presets`); the env-key mode keeps today's page. The key is stored in the
 * browser only (session storage, or local storage when remembered) and sent per request
 * in a header — never in a URL or body.
 */
const KeyPanel = () => {
  const { publicDemo, presets, preset, key, remember, setPreset, setKey, setRemember, clear } = useModelAccess();
  if (!publicDemo) return null;

  const selected = presets.find((p) => p.id === preset);
  const keyLabel = preset === 'demo' ? 'Demo code' : `${selected?.label ?? 'Provider'} API key`;

  return (
    <section aria-label="Model access" className="panel flex flex-col gap-3">
      <p className="m-0 text-sm text-ink-muted">{PUBLIC_NOTICE}</p>
      {/* Shell (docs/demo-shell.md): one wrapped row from 48rem, a full-width column below.
          The 42 px control height is local to this panel so the language pickers keep 40 px. */}
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
        <FormControl size="small" sx={{ minWidth: 220, gap: 0.5, '& .MuiOutlinedInput-root': { height: 42 } }}>
          <FormLabel id="model-preset-label">Provider</FormLabel>
          <Select
            labelId="model-preset-label"
            id="model-preset-selector"
            value={preset}
            onChange={(e) => setPreset(e.target.value)}
          >
            {presets.map((p) => (
              <MenuItem key={p.id} value={p.id}>{p.label}</MenuItem>
            ))}
          </Select>
        </FormControl>
        <TextField
          id="model-key-input"
          label={keyLabel}
          type="password"
          size="small"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          autoComplete="off"
          className="md:flex-1"
          sx={{ minWidth: 260, '& .MuiOutlinedInput-root': { height: 42 } }}
        />
        <FormControlLabel
          control={<Checkbox checked={remember} onChange={(e) => setRemember(e.target.checked)} />}
          label="Remember on this device"
          // In the stacked column the label spans the full width like the other controls.
          sx={(theme) => ({ [theme.breakpoints.down('md')]: { marginLeft: 0, marginRight: 0 } })}
        />
        <Button variant="outlined" onClick={clear} sx={{ height: 42 }}>Clear</Button>
      </div>
      <ModelPicker providerLabel={selected?.label ?? 'the provider'} />
    </section>
  );
};

export default KeyPanel;
