namespace training.catalog;

using { cuid, managed } from '@sap/cds/common';

entity Products : cuid, managed {
  code        : String(30) not null;
  name        : String(100) not null;
  description : String(500);
  price       : Decimal(9,2) not null;
  stock       : Integer default 0;
  active      : Boolean default true;
}
