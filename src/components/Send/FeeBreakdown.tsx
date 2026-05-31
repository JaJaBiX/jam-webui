import { useMemo, PropsWithChildren } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import classNames from 'classnames'
import Balance from '../Balance'
import * as rb from 'react-bootstrap'
import { useSettings } from '../../context/SettingsContext'
import { factorToPercentage, formatSats, isValidNumber } from '../../utils'
import { FeeValues } from '../../hooks/Fees'
import { AmountSats } from '../../libs/JmWalletApi'
import type { CjFeeLimitKind } from './cjFeeQuote'

interface FeeBreakdownProps {
  feeConfigValues?: FeeValues
  numCollaborators: number | null
  amount: number | null
  onClick?: () => void
  highlightEqualFees?: boolean
  highlightedFee?: CjFeeLimitKind | 'both'
}

type FeeCardProps = {
  amount: AmountSats | null
  feeConfigValue: number | undefined
  highlight: boolean
  subtitle?: React.ReactNode
  onClick?: () => void
}
const FeeCard = ({ amount, feeConfigValue, highlight, subtitle, onClick }: FeeCardProps) => {
  const settings = useSettings()
  const { t } = useTranslation()

  return (
    <rb.Card
      className={onClick ? 'cursor-pointer' : undefined}
      onClick={onClick}
      border={highlight ? (settings.theme === 'dark' ? 'light' : 'dark') : undefined}
    >
      <rb.Card.Body
        className={classNames('text-center py-2', {
          'text-muted': !highlight,
        })}
      >
        <div className="fs-5">
          {feeConfigValue === undefined ? (
            t('send.fee_breakdown.placeholder_config_value_not_present')
          ) : (
            <>
              {amount === null ? (
                t('send.fee_breakdown.placeholder_amount_missing_amount')
              ) : (
                <>
                  &le;
                  <Balance convertToUnit={settings.unit} valueString={amount.toString()} showBalance={true} />
                </>
              )}
            </>
          )}
        </div>
        <div className="text-secondary text-small">{subtitle}</div>
      </rb.Card.Body>
    </rb.Card>
  )
}

const FeeBreakdown = ({
  feeConfigValues,
  numCollaborators,
  amount,
  onClick = () => {},
  highlightEqualFees = false,
  highlightedFee,
}: PropsWithChildren<FeeBreakdownProps>) => {
  const { t } = useTranslation()

  /** eg: "0.03%" */
  const maxSettingsRelativeFee = useMemo(() => {
    const maxCjFeeRel = feeConfigValues?.max_cj_fee_rel
    return isValidNumber(maxCjFeeRel)
      ? `${factorToPercentage(maxCjFeeRel!)}%`
      : t('send.fee_breakdown.placeholder_config_value_not_present')
  }, [feeConfigValues, t])

  /** eg: 44658 (expressed in sats) */
  const maxEstimatedRelativeFee = useMemo(() => {
    const maxCjFeeRel = feeConfigValues?.max_cj_fee_rel
    return isValidNumber(maxCjFeeRel) && numCollaborators && amount && amount > 0
      ? Math.ceil(amount * maxCjFeeRel!) * numCollaborators
      : null
  }, [feeConfigValues, amount, numCollaborators])

  /** eg: "8,636 sats" */
  const maxSettingsAbsoluteFee = useMemo(() => {
    const maxCjFeeAbs = feeConfigValues?.max_cj_fee_abs
    return isValidNumber(maxCjFeeAbs)
      ? `${formatSats(maxCjFeeAbs!)} sats`
      : t('send.fee_breakdown.placeholder_config_value_not_present')
  }, [feeConfigValues, t])

  /** eg: 77724 (expressed in sats) */
  const maxEstimatedAbsoluteFee = useMemo(() => {
    const maxCjFeeAbs = feeConfigValues?.max_cj_fee_abs
    return isValidNumber(maxCjFeeAbs) && numCollaborators ? maxCjFeeAbs! * numCollaborators : null
  }, [feeConfigValues, numCollaborators])

  const isAbsoluteFeeHighlighted = useMemo(() => {
    if (highlightedFee) return highlightedFee === 'absolute' || highlightedFee === 'both'
    if (!isValidNumber(maxEstimatedAbsoluteFee) || !isValidNumber(maxEstimatedRelativeFee)) return false

    return (
      maxEstimatedAbsoluteFee! > maxEstimatedRelativeFee! ||
      (highlightEqualFees && maxEstimatedAbsoluteFee === maxEstimatedRelativeFee)
    )
  }, [highlightEqualFees, highlightedFee, maxEstimatedAbsoluteFee, maxEstimatedRelativeFee])

  const isRelativeFeeHighlighted = useMemo(() => {
    if (highlightedFee) return highlightedFee === 'relative' || highlightedFee === 'both'
    if (!isValidNumber(maxEstimatedAbsoluteFee) || !isValidNumber(maxEstimatedRelativeFee)) return false

    return (
      maxEstimatedRelativeFee! > maxEstimatedAbsoluteFee! ||
      (highlightEqualFees && maxEstimatedRelativeFee === maxEstimatedAbsoluteFee)
    )
  }, [highlightEqualFees, highlightedFee, maxEstimatedAbsoluteFee, maxEstimatedRelativeFee])

  return (
    <rb.Row className="mb-2">
      <rb.Col>
        <rb.Form.Label
          className={classNames('mb-1', 'text-small', {
            'text-muted': !isAbsoluteFeeHighlighted,
          })}
        >
          {t('send.fee_breakdown.absolute_limit')}
        </rb.Form.Label>
        <FeeCard
          highlight={isAbsoluteFeeHighlighted}
          amount={maxEstimatedAbsoluteFee}
          feeConfigValue={feeConfigValues?.max_cj_fee_abs}
          subtitle={
            <Trans
              i18nKey="send.fee_breakdown.fee_card_subtitle"
              components={{
                1: <span className="text-decoration-underline link-secondary" />,
              }}
              values={{
                numCollaborators,
                maxFee: maxSettingsAbsoluteFee,
              }}
            />
          }
          onClick={onClick}
        />
      </rb.Col>
      <rb.Col>
        <rb.Form.Label
          className={classNames('mb-1', 'text-small', {
            'text-muted': !isRelativeFeeHighlighted,
          })}
        >
          {t('send.fee_breakdown.relative_limit')}
        </rb.Form.Label>
        <FeeCard
          highlight={isRelativeFeeHighlighted}
          amount={maxEstimatedRelativeFee}
          feeConfigValue={feeConfigValues?.max_cj_fee_rel}
          subtitle={
            <Trans
              i18nKey="send.fee_breakdown.fee_card_subtitle"
              components={{
                1: <span className="text-decoration-underline link-secondary" />,
              }}
              values={{
                numCollaborators,
                maxFee: maxSettingsRelativeFee,
              }}
            />
          }
          onClick={onClick}
        />
      </rb.Col>
    </rb.Row>
  )
}

export default FeeBreakdown
