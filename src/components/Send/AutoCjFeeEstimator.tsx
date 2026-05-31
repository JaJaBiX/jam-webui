import { useCallback, useEffect, useMemo, useState } from 'react'
import * as rb from 'react-bootstrap'
import { useTranslation } from 'react-i18next'
import Balance from '../Balance'
import * as ObwatchApi from '../../libs/JmObwatchApi'
import { AmountSats } from '../../libs/JmWalletApi'
import { FeeValues } from '../../hooks/Fees'
import { useSettings } from '../../context/SettingsContext'
import { factorToPercentage, formatSats, isValidNumber } from '../../utils'
import FeeBreakdown from './FeeBreakdown'
import MatchingOffersTable from './MatchingOffersTable'
import {
  AutoCjFeeQuote,
  CjFeeMode,
  buildAutoCjFeeQuote,
  estimatedMaxCollaboratorFeeFromLimits,
  isOfferWithinManualLimits,
  matchingOffersForAmount,
  offersForTakerSelection,
} from './cjFeeQuote'

interface AutoCjFeeEstimatorProps {
  amountSats: AmountSats | null
  numCollaborators: number | null
  feeMode: CjFeeMode
  excessLiquidity: number
  onExcessLiquidityChange: (value: number) => void
  feeConfigValues?: FeeValues
  onQuoteChange: (quote: AutoCjFeeQuote | undefined) => void
  disabled?: boolean
}

const maxFeesConfigValuesMissing = (feeConfigValues?: FeeValues) =>
  !feeConfigValues || !isValidNumber(feeConfigValues.max_cj_fee_abs) || !isValidNumber(feeConfigValues.max_cj_fee_rel)

export default function AutoCjFeeEstimator({
  amountSats,
  numCollaborators,
  feeMode,
  excessLiquidity,
  onExcessLiquidityChange,
  feeConfigValues,
  onQuoteChange,
  disabled = false,
}: AutoCjFeeEstimatorProps) {
  const { t } = useTranslation()
  const settings = useSettings()
  const [offers, setOffers] = useState<ObwatchApi.Offer[]>([])
  const [fidelityBonds, setFidelityBonds] = useState<Map<string, ObwatchApi.FidelityBond>>()
  const [isLoadingOrderbook, setIsLoadingOrderbook] = useState(true)
  const [orderbookErrorMessage, setOrderbookErrorMessage] = useState<string>()
  const [reloadCounter, setReloadCounter] = useState(0)

  const loadOrderbook = useCallback(
    (signal: AbortSignal) => {
      setIsLoadingOrderbook(true)
      setOrderbookErrorMessage(undefined)

      return ObwatchApi.fetchOrderbook({ signal })
        .then((orderbook) => {
          if (signal.aborted) return

          setOffers(orderbook.offers || [])
          setFidelityBonds(new Map((orderbook.fidelitybonds || []).map((bond) => [bond.counterparty, bond])))
        })
        .catch((err) => {
          if (signal.aborted) return

          setOrderbookErrorMessage(
            t('orderbook.error_loading_orderbook_failed', {
              reason: err.message || t('global.errors.reason_unknown'),
            }),
          )
          setOffers([])
          setFidelityBonds(undefined)
        })
        .finally(() => {
          if (!signal.aborted) {
            setIsLoadingOrderbook(false)
          }
        })
    },
    [t],
  )

  useEffect(() => {
    const abortCtrl = new AbortController()
    loadOrderbook(abortCtrl.signal)
    return () => abortCtrl.abort()
  }, [loadOrderbook, reloadCounter])

  const quote = useMemo(
    () =>
      buildAutoCjFeeQuote({
        offers,
        amountSats,
        numCollaborators,
        excessLiquidity,
      }),
    [amountSats, excessLiquidity, numCollaborators, offers],
  )

  useEffect(() => {
    onQuoteChange(quote ?? undefined)
  }, [onQuoteChange, quote])

  const amountMatchingOffers = useMemo(() => matchingOffersForAmount(offers, amountSats), [amountSats, offers])

  const manualAcceptedOffers = useMemo(
    () =>
      offersForTakerSelection(
        amountMatchingOffers.filter((offer) =>
          isOfferWithinManualLimits(offer, feeConfigValues?.max_cj_fee_abs, feeConfigValues?.max_cj_fee_rel),
        ),
      ),
    [amountMatchingOffers, feeConfigValues],
  )

  const visibleMatchingOffers = useMemo(
    () => (feeMode === 'auto' ? (quote?.selectedOffers ?? []) : manualAcceptedOffers),
    [feeMode, manualAcceptedOffers, quote],
  )

  const manualEstimatedMaxCollaboratorFee = useMemo(
    () =>
      estimatedMaxCollaboratorFeeFromLimits(
        amountSats,
        numCollaborators,
        feeConfigValues?.max_cj_fee_abs,
        feeConfigValues?.max_cj_fee_rel,
      ),
    [amountSats, feeConfigValues, numCollaborators],
  )

  const status = useMemo(() => {
    if (!isValidNumber(amountSats) || amountSats! <= 0) {
      return { variant: 'secondary', text: t('send.cj_fee_auto.status_enter_amount') }
    }
    if (isLoadingOrderbook) {
      return { variant: 'secondary', text: t('send.cj_fee_auto.status_loading') }
    }
    if (orderbookErrorMessage) {
      return { variant: 'warning', text: t('send.cj_fee_auto.status_error') }
    }
    if (!quote?.isReady) {
      return {
        variant: 'warning',
        text: t('send.cj_fee_auto.status_insufficient', {
          available: quote?.selectedOffers.length ?? 0,
          required: quote?.requiredOffers ?? 0,
        }),
      }
    }

    return {
      variant: 'success',
      text: t('send.cj_fee_auto.status_ready', {
        count: quote.selectedOffers.length,
      }),
    }
  }, [amountSats, isLoadingOrderbook, orderbookErrorMessage, quote, t])

  const matchingOffersEmptyMessage = useMemo(() => {
    if (!isValidNumber(amountSats) || amountSats! <= 0) return t('send.matching_offers.empty_amount')
    if (feeMode === 'manual' && maxFeesConfigValuesMissing(feeConfigValues)) {
      return t('send.matching_offers.empty_manual_limits')
    }
    return t('send.matching_offers.empty')
  }, [amountSats, feeConfigValues, feeMode, t])

  const feeSummary = useMemo(() => {
    if (feeMode === 'auto') {
      if (!quote?.isReady) return null

      return {
        title: t('send.fee_summary.auto_title'),
        lines: [
          t('send.fee_summary.auto_per_collaborator', {
            maxAbs: `${formatSats(quote.maxCjFeeAbs)} sats`,
            maxRel: `${factorToPercentage(quote.maxCjFeeRel, 4)}%`,
          }),
          t('send.fee_summary.auto_total', {
            numCollaborators: quote.numCollaborators,
          }),
          t('send.fee_summary.auto_liquidity', {
            required: quote.requiredOffers,
            matching: quote.selectedOffers.length,
            amountCompatible: quote.matchingOffers.length,
          }),
        ],
        total: quote.estimatedMaxCollaboratorFee,
      }
    }

    if (manualEstimatedMaxCollaboratorFee === null) return null

    return {
      title: t('send.fee_summary.manual_title'),
      lines: [
        t('send.fee_summary.manual_per_collaborator', {
          maxAbs: `${formatSats(feeConfigValues!.max_cj_fee_abs!)} sats`,
          maxRel: `${factorToPercentage(feeConfigValues!.max_cj_fee_rel!, 4)}%`,
        }),
        t('send.fee_summary.manual_total', {
          numCollaborators,
        }),
        t('send.fee_summary.manual_liquidity', {
          accepted: manualAcceptedOffers.length,
          matching: amountMatchingOffers.length,
        }),
      ],
      total: manualEstimatedMaxCollaboratorFee,
    }
  }, [
    amountMatchingOffers.length,
    feeConfigValues,
    feeMode,
    manualAcceptedOffers.length,
    manualEstimatedMaxCollaboratorFee,
    numCollaborators,
    quote,
    t,
  ])

  return (
    <>
      {feeMode === 'auto' && (
        <div className="mt-4 border-top border-bottom py-3">
          <div className="d-flex flex-column flex-md-row justify-content-between align-items-md-start gap-2">
            <div>
              <div>{t('send.cj_fee_auto.title')}</div>
              <rb.Form.Text className="text-secondary">
                {t('send.cj_fee_auto.subtitle', {
                  amount: isValidNumber(amountSats) ? formatSats(amountSats!) : '...',
                  numCollaborators: numCollaborators ?? '...',
                  excessLiquidity,
                })}
              </rb.Form.Text>
            </div>
            <rb.Badge bg={status.variant} className="align-self-start">
              {status.text}
            </rb.Badge>
          </div>

          <rb.Form.Group className="mt-3">
            <rb.Row className="align-items-end">
              <rb.Col>
                <rb.Form.Label>{t('send.cj_fee_auto.excess_liquidity_label')}</rb.Form.Label>
                <rb.Form.Text className="d-block text-secondary">
                  {t('send.cj_fee_auto.excess_liquidity_description')}
                </rb.Form.Text>
              </rb.Col>
              <rb.Col xs={4} md={3}>
                <rb.Form.Control
                  type="number"
                  min={0}
                  step={1}
                  value={excessLiquidity}
                  disabled={disabled}
                  onChange={(event) => {
                    const parsed = parseInt(event.target.value, 10)
                    onExcessLiquidityChange(Number.isFinite(parsed) ? Math.max(0, parsed) : 0)
                  }}
                />
              </rb.Col>
            </rb.Row>
          </rb.Form.Group>

          {quote?.isReady ? (
            <>
              <FeeBreakdown
                feeConfigValues={{
                  max_cj_fee_abs: quote.maxCjFeeAbs,
                  max_cj_fee_rel: quote.maxCjFeeRel,
                }}
                numCollaborators={numCollaborators}
                amount={amountSats}
                highlightedFee={quote.thresholdFeeType}
              />
              <rb.Form.Text className="d-block text-secondary">
                {t('send.cj_fee_auto.limits_summary', {
                  maxAbs: `${formatSats(quote.maxCjFeeAbs)} sats`,
                  maxRel: `${factorToPercentage(quote.maxCjFeeRel, 4)}%`,
                })}
              </rb.Form.Text>
              <rb.Form.Text className="d-block text-secondary">
                {t('send.cj_fee_auto.estimated_total')}
                &nbsp;&le;
                <Balance
                  valueString={String(quote.estimatedMaxCollaboratorFee)}
                  convertToUnit={settings.unit}
                  showBalance={true}
                />
              </rb.Form.Text>
            </>
          ) : (
            <rb.Alert variant={status.variant === 'warning' ? 'warning' : 'info'} className="mt-3 mb-0">
              {status.text}
              {orderbookErrorMessage && (
                <div className="mt-2">
                  <rb.Button size="sm" variant="outline-dark" onClick={() => setReloadCounter((value) => value + 1)}>
                    {t('send.cj_fee_auto.retry')}
                  </rb.Button>
                </div>
              )}
            </rb.Alert>
          )}
        </div>
      )}

      {feeSummary && (
        <rb.Alert variant="info" className="mt-3">
          <div className="fw-bold mb-1">{feeSummary.title}</div>
          <div>
            {feeSummary.lines.map((line) => (
              <div key={line}>{line}</div>
            ))}
            <div className="mt-1">
              {t('send.fee_summary.total_prefix')}
              &nbsp;&le;
              <Balance valueString={String(feeSummary.total)} convertToUnit={settings.unit} showBalance={true} />
            </div>
          </div>
        </rb.Alert>
      )}

      <MatchingOffersTable
        offers={visibleMatchingOffers}
        fidelityBonds={fidelityBonds}
        isLoading={isLoadingOrderbook}
        errorMessage={orderbookErrorMessage}
        emptyMessage={matchingOffersEmptyMessage}
      />
    </>
  )
}
