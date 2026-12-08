using { training.catalog as catalog } from '../../db/schema';

@path: '/catalog'
service CatalogService {
  entity Products as projection on catalog.Products actions {
    action decreaseStock(quantity : Integer) returns Products;
    action increaseStock(quantity : Integer) returns Products;
  };
}
