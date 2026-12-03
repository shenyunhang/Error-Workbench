import * as Keychain from 'react-native-keychain';

const CREDENTIAL_SERVICE_PREFIX = 'cn.example.errorworkbench.provider.';

function buildService(providerIdentifier: string): string {
  return `${CREDENTIAL_SERVICE_PREFIX}${providerIdentifier}`;
}

export async function storeApiKey(
  providerIdentifier: string,
  apiKey: string,
): Promise<void> {
  await Keychain.setGenericPassword(providerIdentifier, apiKey, {
    service: buildService(providerIdentifier),
  });
}

export async function readApiKey(
  providerIdentifier: string,
): Promise<string | null> {
  const credentials = await Keychain.getGenericPassword({
    service: buildService(providerIdentifier),
  });
  return credentials === false ? null : credentials.password;
}

export async function removeApiKey(providerIdentifier: string): Promise<void> {
  await Keychain.resetGenericPassword({
    service: buildService(providerIdentifier),
  });
}

export async function hasApiKey(providerIdentifier: string): Promise<boolean> {
  return (await readApiKey(providerIdentifier)) !== null;
}
