export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface ShopAgent extends GeoPoint {
  id: string;
  name: string;
  address: string;
  color: string;
  icon: string;
}

export interface MapPanelProps {
  shops: ShopAgent[];
  selectedShopId: string | null;
  userLocation: GeoPoint | null;
  draftLocation: GeoPoint | null;
  pickMode: boolean;
  onSelectShop: (shopId: string) => void;
  onPickLocation: (point: GeoPoint) => void;
}
