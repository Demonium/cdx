const cds = require('@sap/cds')
const { createContainer } = require('../../src/container')
const CapErrorAdapter = require('../../src/adapters/CapErrorAdapter')
// cdx:imports

module.exports = class CatalogService extends cds.ApplicationService {
  async init() {
    const container = await createContainer()
    const { productService } = container
    const { Products } = this.entities
    // cdx:services
    this.on('decreaseStock', Products, async function decreaseStockProductHandler(request) {
      try {
        return await productService.decreaseStock(
          CapErrorAdapter.keyOf(request),
          request.data.quantity
        )
      } catch (error) {
        return CapErrorAdapter.reject(request, error)
      }
    })
    this.on('increaseStock', Products, async function increaseStockProductHandler(request) {
      try {
        return await productService.increaseStock(
          CapErrorAdapter.keyOf(request),
          request.data.quantity
        )
      } catch (error) {
        return CapErrorAdapter.reject(request, error)
      }
    })
    // cdx:handlers
    return super.init()
  }
}
