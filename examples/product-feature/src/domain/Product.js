const ProductGenerated = require('../generated/domain/Product.generated')
const BusinessError = require('../errors/BusinessError')
// cdx:imports

class Product extends ProductGenerated {
  isAvailable() {
    return this.active && this.stock > 0
  }

  decreaseStock(quantity) {
    const value = Number(quantity)

    if (!Number.isInteger(value) || value <= 0) {
      throw new BusinessError('La quantité doit être un entier positif', 400, 'quantity')
    }

    if (value > this.stock) {
      throw new BusinessError('Stock insuffisant', 409, 'quantity')
    }

    this.stock -= value
  }

  increaseStock(quantity) {
    const value = Number(quantity)

    if (!Number.isInteger(value) || value <= 0) {
      throw new BusinessError('La quantité doit être un entier positif', 400, 'quantity')
    }

    this.stock += value
  }

  // cdx:actions
}

module.exports = Product
