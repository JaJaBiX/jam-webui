import { useCallback, useEffect, useMemo, useState } from 'react'
import * as rb from 'react-bootstrap'
import { useTranslation } from 'react-i18next'
import { TFunction } from 'i18next'
import Balance from '../Balance'
import Sprite from '../Sprite'
import * as ObwatchApi from '../../libs/JmObwatchApi'
import * as Api from '../../libs/JmWalletApi'
import { FeeValues, TxFee } from '../../hooks/Fees'
import { useSettings } from '../../context/SettingsContext'
import { CurrentWallet } from '../../context/WalletContext'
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

type AmountSats = Api.AmountSats

interface AutoCjFeeEstimatorProps {
  wallet: CurrentWallet
  amountSats: AmountSats | null
  numCollaborators: number | null
  destinationAddress?: Api.BitcoinAddress
  txFee?: TxFee
  feeMode: CjFeeMode
  excessLiquidity: number
  onExcessLiquidityChange: (value: number) => void
  feeConfigValues?: FeeValues
  onQuoteChange: (quote: AutoCjFeeQuote | undefined) => void
  disabled?: boolean
}

const maxFeesConfigValuesMissing = (feeConfigValues?: FeeValues) =>
  !feeConfigValues || !isValidNumber(feeConfigValues.max_cj_fee_abs) || !isValidNumber(feeConfigValues.max_cj_fee_rel)

const estimateP2wpkhTxFee = (inputs: number, outputs: number, feeRateSatsPerKvbyte: number) => {
  const nonWitnessBytes = 4 + 4 + 2 + 41 * inputs + 31 * outputs
  const witnessBytes = 2 + 108 * inputs
  const vsize = Math.ceil(nonWitnessBytes + 0.25 * witnessBytes)
  return Math.floor((vsize * feeRateSatsPerKvbyte) / 1_000)
}

const estimateCoinjoinMiningFee = (
  txFee: TxFee | undefined,
  txFeeFactor: number | undefined,
  numCollaborators: number | null,
) => {
  if (!txFee || txFee.unit !== 'sats/kilo-vbyte' || !isValidNumber(txFee.value)) return null
  if (!isValidNumber(numCollaborators) || numCollaborators! <= 0) return null

  const maxFeeRateSatsPerKvbyte = txFee.value! * (1 + Math.max(0, txFeeFactor ?? 0))
  return estimateP2wpkhTxFee(3, 2, maxFeeRateSatsPerKvbyte) * numCollaborators!
}

const formatTxFeeSetting = (txFee: TxFee | undefined, txFeeFactor: number | undefined, t: TFunction) => {
  if (!txFee || !isValidNumber(txFee.value) || !txFee.unit) return null

  if (txFee.unit === 'blocks')
    return t('send.confirm_send_modal.text_miner_fee_in_targeted_blocks', { count: txFee.value })

  const minFeeRate = txFee.value! / 1_000
  const maxFeeRate = minFeeRate * (1 + Math.max(0, txFeeFactor ?? 0))
  const formatFeeRate = (val: number) =>
    val.toLocaleString(undefined, {
      maximumFractionDigits: 2,
    })

  return minFeeRate.toFixed(2) === maxFeeRate.toFixed(2)
    ? t('send.confirm_send_modal.text_miner_fee_in_satspervbyte_exact', { value: formatFeeRate(minFeeRate) })
    : t('send.confirm_send_modal.text_miner_fee_in_satspervbyte_randomized', {
        min: formatFeeRate(minFeeRate),
        max: formatFeeRate(maxFeeRate),
      })
}

export default function AutoCjFeeEstimator({
  wallet,
  amountSats,
  numCollaborators,
  destinationAddress,
  txFee,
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
  const [backendMiningFeeEstimate, setBackendMiningFeeEstimate] = useState<AmountSats | null>(null)
  const [isLoadingMiningFeeEstimate, setIsLoadingMiningFeeEstimate] = useState(false)
  const [miningFeeEstimateError, setMiningFeeEstimateError] = useState(false)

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

  const collaboratorFeeSummary = useMemo(() => {
    if (feeMode === 'auto') {
      if (!quote?.isReady) return null

      return {
        amount: quote.estimatedMaxCollaboratorFee,
        detailKey: 'auto',
        details: {
          maxAbs: `${formatSats(quote.maxCjFeeAbs)} sats`,
          maxRel: `${factorToPercentage(quote.maxCjFeeRel, 4)}%`,
          numCollaborators: quote.numCollaborators,
          required: quote.requiredOffers,
          matching: quote.selectedOffers.length,
          amountCompatible: quote.matchingOffers.length,
        },
      }
    }

    if (manualEstimatedMaxCollaboratorFee === null) return null

    return {
      amount: manualEstimatedMaxCollaboratorFee,
      detailKey: 'manual',
      details: {
        maxAbs: `${formatSats(feeConfigValues!.max_cj_fee_abs!)} sats`,
        maxRel: `${factorToPercentage(feeConfigValues!.max_cj_fee_rel!, 4)}%`,
        numCollaborators,
        accepted: manualAcceptedOffers.length,
        matching: amountMatchingOffers.length,
      },
    }
  }, [
    amountMatchingOffers.length,
    feeConfigValues,
    feeMode,
    manualAcceptedOffers.length,
    manualEstimatedMaxCollaboratorFee,
    numCollaborators,
    quote,
  ])

  const fallbackMiningFeeEstimate = useMemo(
    () => estimateCoinjoinMiningFee(txFee, feeConfigValues?.tx_fees_factor, numCollaborators ?? null),
    [feeConfigValues?.tx_fees_factor, numCollaborators, txFee],
  )

  const miningFeeSetting = useMemo(
    () => formatTxFeeSetting(txFee, feeConfigValues?.tx_fees_factor, t),
    [feeConfigValues?.tx_fees_factor, t, txFee],
  )

  const txFeeUnit = txFee?.unit
  const txFeeValue = txFee?.value

  useEffect(() => {
    if (!txFeeUnit || !isValidNumber(txFeeValue) || !isValidNumber(numCollaborators) || numCollaborators! <= 0) {
      setBackendMiningFeeEstimate(null)
      setIsLoadingMiningFeeEstimate(false)
      setMiningFeeEstimateError(false)
      return
    }

    const abortCtrl = new AbortController()
    setBackendMiningFeeEstimate(null)
    setIsLoadingMiningFeeEstimate(true)
    setMiningFeeEstimateError(false)

    Api.postCoinjoinFeeEstimate(
      { ...wallet, signal: abortCtrl.signal },
      {
        txfee: txFeeValue!,
        counterparties: numCollaborators!,
        ...(destinationAddress ? { destination: destinationAddress } : {}),
      },
    )
      .then((res) => (res.ok ? res.json() : Api.Helper.throwError(res)))
      .then((data: Api.CoinjoinFeeEstimateResponse) => {
        if (!abortCtrl.signal.aborted) {
          setBackendMiningFeeEstimate(data.txfee_sats)
        }
      })
      .catch((err) => {
        if (abortCtrl.signal.aborted) return
        if (process.env.NODE_ENV === 'development') {
          console.warn('Failed to load coinjoin mining fee estimate:', err)
        }
        setBackendMiningFeeEstimate(fallbackMiningFeeEstimate)
        setMiningFeeEstimateError(true)
      })
      .finally(() => {
        if (!abortCtrl.signal.aborted) {
          setIsLoadingMiningFeeEstimate(false)
        }
      })

    return () => abortCtrl.abort()
  }, [destinationAddress, fallbackMiningFeeEstimate, numCollaborators, txFeeUnit, txFeeValue, wallet])

  const miningFeeEstimate = backendMiningFeeEstimate ?? fallbackMiningFeeEstimate

  const totalFeeEstimate = useMemo(() => {
    if (!collaboratorFeeSummary || miningFeeEstimate === null) return null
    return collaboratorFeeSummary.amount + miningFeeEstimate
  }, [collaboratorFeeSummary, miningFeeEstimate])

  const feeSummaryDetails = useMemo(() => {
    if (!collaboratorFeeSummary) return []

    const lines = [
      t('send.fee_summary.details_total'),
      collaboratorFeeSummary.detailKey === 'auto'
        ? t('send.fee_summary.details_auto_cjfee', collaboratorFeeSummary.details)
        : t('send.fee_summary.details_manual_cjfee', collaboratorFeeSummary.details),
    ]

    if (miningFeeEstimate !== null && miningFeeSetting) {
      lines.push(
        t('send.fee_summary.details_mining_estimate', {
          numCollaborators,
          feeRate: miningFeeSetting,
        }),
      )
    } else if (isLoadingMiningFeeEstimate) {
      lines.push(t('send.fee_summary.details_mining_loading'))
    } else if (miningFeeEstimateError) {
      lines.push(t('send.fee_summary.details_mining_unavailable'))
    } else if (miningFeeSetting) {
      lines.push(t('send.fee_summary.details_mining_target', { miningFeeSetting }))
    }

    return lines
  }, [
    collaboratorFeeSummary,
    isLoadingMiningFeeEstimate,
    miningFeeEstimate,
    miningFeeEstimateError,
    miningFeeSetting,
    numCollaborators,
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

      {collaboratorFeeSummary && (
        <rb.Alert variant="info" className="mt-3">
          <div className="d-flex align-items-center justify-content-between mb-2">
            <div className="fw-bold">{t('send.fee_summary.title')}</div>
            <rb.OverlayTrigger
              placement="left"
              overlay={
                <rb.Popover>
                  <rb.Popover.Header>{t('send.fee_summary.details_title')}</rb.Popover.Header>
                  <rb.Popover.Body>
                    {feeSummaryDetails.map((line) => (
                      <div className="mb-2" key={line}>
                        {line}
                      </div>
                    ))}
                  </rb.Popover.Body>
                </rb.Popover>
              }
            >
              <rb.Button variant="link" className="unstyled d-inline-flex align-items-center p-0">
                <Sprite symbol="info" width="18" height="18" />
              </rb.Button>
            </rb.OverlayTrigger>
          </div>
          <div className="d-flex justify-content-between gap-3">
            <span>{t('send.fee_summary.total')}</span>
            <strong className="text-end">
              {totalFeeEstimate !== null ? (
                <>
                  &asymp;
                  <Balance valueString={String(totalFeeEstimate)} convertToUnit={settings.unit} showBalance={true} />
                </>
              ) : isLoadingMiningFeeEstimate ? (
                t('send.fee_summary.calculating')
              ) : (
                t('send.fee_summary.total_unknown')
              )}
            </strong>
          </div>
          <div className="d-flex justify-content-between gap-3">
            <span>{t('send.fee_summary.collaborator_fee')}</span>
            <span className="text-end">
              &le;
              <Balance
                valueString={String(collaboratorFeeSummary.amount)}
                convertToUnit={settings.unit}
                showBalance={true}
              />
            </span>
          </div>
          <div className="d-flex justify-content-between gap-3">
            <span>{t('send.fee_summary.bitcoin_fee')}</span>
            <span className="text-end">
              {miningFeeEstimate !== null ? (
                <>
                  &asymp;
                  <Balance valueString={String(miningFeeEstimate)} convertToUnit={settings.unit} showBalance={true} />
                </>
              ) : isLoadingMiningFeeEstimate ? (
                t('send.fee_summary.calculating')
              ) : (
                t('send.fee_summary.bitcoin_fee_unknown')
              )}
            </span>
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
