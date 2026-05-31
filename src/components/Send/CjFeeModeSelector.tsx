import * as rb from 'react-bootstrap'
import { useTranslation } from 'react-i18next'
import { CjFeeMode } from './cjFeeQuote'

interface CjFeeModeSelectorProps {
  value: CjFeeMode
  onChange: (mode: CjFeeMode) => void
  disabled?: boolean
}

export default function CjFeeModeSelector({ value, onChange, disabled = false }: CjFeeModeSelectorProps) {
  const { t } = useTranslation()

  return (
    <rb.Form.Group className="mt-4">
      <rb.Form.Label>{t('send.cj_fee_mode.label')}</rb.Form.Label>
      <rb.ButtonGroup className="w-100">
        {(['auto', 'manual'] as CjFeeMode[]).map((mode) => (
          <rb.Button
            key={mode}
            variant={value === mode ? 'dark' : 'outline-secondary'}
            disabled={disabled}
            onClick={() => onChange(mode)}
          >
            {t(`send.cj_fee_mode.${mode}`)}
          </rb.Button>
        ))}
      </rb.ButtonGroup>
    </rb.Form.Group>
  )
}
