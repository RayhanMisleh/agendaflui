import { describe, expect, it } from 'vitest'
import { acceptsBoleto, acceptsCard, acceptsPix, asaasBillingType, METHOD_LABEL, methodFromAsaas, paymentMethodOf } from '@/server/domain/platform/billing/methods'

describe('forma de cobrança', () => {
  it('traduz para o Asaas: Pix, boleto e cartão têm a própria; "cartão ou Pix" deixa escolher', () => {
    expect(asaasBillingType('PIX')).toBe('PIX')
    expect(asaasBillingType('BOLETO')).toBe('BOLETO')
    expect(asaasBillingType('PIX_BOLETO')).toBe('BOLETO')
    expect(asaasBillingType('CREDIT_CARD')).toBe('CREDIT_CARD')
    expect(asaasBillingType('PIX_CARD')).toBe('UNDEFINED')
  })

  it('a forma local vale enquanto o Asaas ainda a reconhece; senão vale a do Asaas', () => {
    expect(methodFromAsaas('BOLETO', 'PIX_BOLETO')).toBe('PIX_BOLETO')
    expect(methodFromAsaas('UNDEFINED', 'PIX_CARD')).toBe('PIX_CARD')
    expect(methodFromAsaas('PIX', 'BOLETO')).toBe('PIX')
    expect(methodFromAsaas('BOLETO', 'PIX')).toBe('BOLETO')
    expect(methodFromAsaas('CREDIT_CARD', 'PIX')).toBe('CREDIT_CARD')
    expect(methodFromAsaas('UNDEFINED', 'PIX')).toBe('PIX_CARD')
  })

  it('o mês guarda a forma que o pagador usou; sem escolha ainda, nenhuma', () => {
    expect(paymentMethodOf('PIX')).toBe('PIX')
    expect(paymentMethodOf('CREDIT_CARD')).toBe('CREDIT_CARD')
    expect(paymentMethodOf('UNDEFINED')).toBeNull()
  })

  it('diz o que cada forma aceita', () => {
    expect([acceptsPix('PIX_CARD'), acceptsBoleto('PIX_CARD'), acceptsCard('PIX_CARD')]).toEqual([true, false, true])
    expect([acceptsPix('CREDIT_CARD'), acceptsBoleto('CREDIT_CARD'), acceptsCard('CREDIT_CARD')]).toEqual([false, false, true])
    expect([acceptsPix('PIX_BOLETO'), acceptsBoleto('PIX_BOLETO'), acceptsCard('PIX_BOLETO')]).toEqual([true, true, false])
  })

  it('tem rótulo para todas', () => {
    expect(Object.values(METHOD_LABEL)).toEqual(['Pix', 'Boleto', 'Pix ou boleto', 'Cartão', 'Cartão ou Pix'])
  })
})
