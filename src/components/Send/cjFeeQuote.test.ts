import * as ObwatchApi from '../../libs/JmObwatchApi'
import {
  buildAutoCjFeeQuote,
  cheapestOfferPerCounterparty,
  estimatedMaxCollaboratorFeeFromLimits,
  isOfferWithinManualLimits,
  matchingOffersForAmount,
} from './cjFeeQuote'

const offer = (overrides: Partial<ObwatchApi.Offer>): ObwatchApi.Offer => ({
  counterparty: 'maker',
  oid: 0,
  ordertype: 'sw0reloffer',
  minsize: 27_300,
  maxsize: 10_000_000,
  txfee: 0,
  cjfee: '0.001',
  fidelity_bond_value: 0,
  ...overrides,
})

describe('cjFeeQuote', () => {
  it('filters offers by type, amount range, and parseable fee values', () => {
    const matchingOffers = matchingOffersForAmount(
      [
        offer({ counterparty: 'rel', cjfee: '0.001', txfee: 30 }),
        offer({ counterparty: 'abs', ordertype: 'sw0absoffer', cjfee: 1_500 }),
        offer({ counterparty: 'too-small', maxsize: 99_999 }),
        offer({ counterparty: 'equal-max', maxsize: 100_000 }),
        offer({ counterparty: 'equal-min', minsize: 100_000 }),
        offer({ counterparty: 'too-large', minsize: 200_001 }),
        offer({ counterparty: 'bad-fee', cjfee: 'invalid' }),
        offer({ counterparty: 'bad-type', ordertype: 'unknown' }),
      ],
      100_000,
    )

    expect(matchingOffers.map((it) => it.counterparty)).toEqual(['rel', 'abs'])
    expect(matchingOffers.map((it) => it.grossCjFeeSats)).toEqual([100, 1_500])
    expect(matchingOffers.map((it) => it.effectiveFeeSats)).toEqual([70, 1_500])
  })

  it('keeps the cheapest effective offer per counterparty', () => {
    const matchingOffers = matchingOffersForAmount(
      [
        offer({ counterparty: 'same-maker', oid: 0, cjfee: '0.001' }),
        offer({ counterparty: 'same-maker', oid: 1, ordertype: 'sw0absoffer', cjfee: 80, txfee: 30 }),
        offer({ counterparty: 'other-maker', oid: 0, cjfee: '0.002' }),
      ],
      100_000,
    )

    const dedupedOffers = cheapestOfferPerCounterparty(matchingOffers)

    expect(dedupedOffers).toHaveLength(2)
    expect(dedupedOffers.find((it) => it.counterparty === 'same-maker')?.effectiveFeeSats).toBe(50)
  })

  it('builds automatic thresholds from collaborator count plus excess liquidity', () => {
    const quote = buildAutoCjFeeQuote({
      amountSats: 100_000,
      numCollaborators: 2,
      excessLiquidity: 1,
      offers: [
        offer({ counterparty: 'a', ordertype: 'sw0absoffer', cjfee: 40 }),
        offer({ counterparty: 'b', ordertype: 'sw0absoffer', cjfee: 60 }),
        offer({ counterparty: 'c', ordertype: 'sw0absoffer', cjfee: 80 }),
        offer({ counterparty: 'd', ordertype: 'sw0absoffer', cjfee: 100 }),
      ],
    })

    expect(quote?.isReady).toBe(true)
    expect(quote?.requiredOffers).toBe(3)
    expect(quote?.selectedOffers.map((it) => it.counterparty)).toEqual(['a', 'b', 'c'])
    expect(quote?.maxCjFeeAbs).toBe(80)
    expect(quote?.maxCjFeeRel).toBe(0.0008)
    expect(quote?.thresholdFeeType).toBe('absolute')
    expect(quote?.estimatedMaxCollaboratorFee).toBe(160)
  })

  it('marks quote as not ready when there are too few unique counterparties', () => {
    const quote = buildAutoCjFeeQuote({
      amountSats: 100_000,
      numCollaborators: 2,
      excessLiquidity: 1,
      offers: [
        offer({ counterparty: 'a', ordertype: 'sw0absoffer', cjfee: 40 }),
        offer({ counterparty: 'b', ordertype: 'sw0absoffer', cjfee: 60 }),
      ],
    })

    expect(quote?.isReady).toBe(false)
    expect(quote?.requiredOffers).toBe(3)
    expect(quote?.selectedOffers).toHaveLength(2)
  })

  it('uses JoinMarket manual limit semantics for visible manual matches', () => {
    const [cheapAbs, cheapRel, expensive] = matchingOffersForAmount(
      [
        offer({ counterparty: 'cheap-abs', ordertype: 'sw0absoffer', cjfee: 500 }),
        offer({ counterparty: 'cheap-rel', ordertype: 'sw0reloffer', cjfee: '0.0001', txfee: 5 }),
        offer({ counterparty: 'expensive', ordertype: 'sw0absoffer', cjfee: 50_000 }),
      ],
      100_000,
    )

    expect(isOfferWithinManualLimits(cheapAbs, 1_000, 0.00001)).toBe(true)
    expect(isOfferWithinManualLimits(cheapRel, 1, 0.0002)).toBe(true)
    expect(isOfferWithinManualLimits(expensive, 1_000, 0.0002)).toBe(false)
  })

  it('estimates the maximum collaborator fee from manual limits', () => {
    expect(estimatedMaxCollaboratorFeeFromLimits(100_000, 8, 180, 0.00002)).toBe(1_440)
    expect(estimatedMaxCollaboratorFeeFromLimits(100_000, 8, 1, 0.00002)).toBe(16)
    expect(estimatedMaxCollaboratorFeeFromLimits(10, 8, 180, 0.00002)).toBe(10)
  })
})
