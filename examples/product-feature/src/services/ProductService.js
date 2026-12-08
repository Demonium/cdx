const Product = require('../domain/Product')
const BusinessError = require('../errors/BusinessError')

class ProductService {
  productRepository

  constructor(productRepository) {
    if (!productRepository) {
      throw new TypeError('ProductService exige un ProductRepository')
    }

    this.productRepository = productRepository
  }

  async getProduct(id) {
    const data = await this.productRepository.findById(id)

    if (!data) {
      throw new BusinessError(`Product ${id} introuvable`, 404, 'ID')
    }

    return new Product(data)
  }

  async listProducts() {
    const rows = await this.productRepository.findAll()

    return rows.map((row) => new Product(row))
  }

  async decreaseStock(id, quantity) {
    const product = await this.getProduct(id)

    if (!product.active) {
      throw new BusinessError('Product inactif', 400)
    }

    product.decreaseStock(quantity)

    await this.productRepository.update(product.ID, { stock: product.stock })

    return product
  }

  async increaseStock(id, quantity) {
    const product = await this.getProduct(id)

    if (!product.active) {
      throw new BusinessError('Product inactif', 400)
    }

    product.increaseStock(quantity)

    await this.productRepository.update(product.ID, { stock: product.stock })

    return product
  }

  // cdx:actions
}

module.exports = ProductService
