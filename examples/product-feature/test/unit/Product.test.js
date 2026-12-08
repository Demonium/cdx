const Product = require('../../src/domain/Product')
const BusinessError = require('../../src/errors/BusinessError')

describe('Product', () => {
  const data = {
    ID: '11111111-1111-1111-1111-111111111111',
    code: 'code-1',
    name: 'name-1',
    description: 'description-1',
    price: 1,
    stock: 5,
    active: true
  }

  it('initialise les propriétés depuis les données CAP', () => {
    const item = new Product(data)

    expect(item.ID).toBe('11111111-1111-1111-1111-111111111111')
  })

  it('ne persiste que les valeurs définies', () => {
    const values = new Product(data).toPersistence()

    expect(values.ID).toBe('11111111-1111-1111-1111-111111111111')
    expect(Object.values(values)).not.toContain(undefined)
  })

  it('est disponible lorsqu’il est actif et en stock', () => {
    expect(new Product(data).isAvailable()).toBe(true)
    expect(new Product({ ...data, stock: 0 }).isAvailable()).toBe(false)
  })

  it('décrémente le stock', () => {
    const item = new Product(data)

    item.decreaseStock(2)

    expect(item.stock).toBe(3)
  })

  it('refuse une quantité invalide ou supérieure au stock', () => {
    const item = new Product(data)

    expect(() => item.decreaseStock(0)).toThrow(BusinessError)
    expect(() => item.decreaseStock(99)).toThrow('Stock insuffisant')
  })

  it('incrémente le stock', () => {
    const item = new Product(data)

    item.increaseStock(2)

    expect(item.stock).toBe(7)
  })

  it('refuse une quantité d’incrément invalide', () => {
    expect(() => new Product(data).increaseStock(-1)).toThrow(BusinessError)
  })
})
