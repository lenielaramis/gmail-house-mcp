export type StoredAccount = {
  id: string;
  email: string;
  label?: string;
  scopes: string[];
  refreshTokenEnc: string;
  createdAt: string;
  updatedAt: string;
  lastRefreshAt?: string;
  isDefault?: boolean;
};

export type VaultDocument = {
  version: 1;
  accounts: StoredAccount[];
};

export type AccountPublic = {
  id: string;
  email: string;
  label?: string;
  scopes: string[];
  scopePack: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
  lastRefreshAt?: string;
};
