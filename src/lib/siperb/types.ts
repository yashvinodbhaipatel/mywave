export interface SiperbLoginResponse {
  UserId: string;
  SessionToken: string;
}

export interface SiperbDeviceRaw {
  Id?: string;
  DeviceId?: string;
  DeviceToken?: string;
  ProvisionToken?: string;
  Platform?: string;
  Description?: string;
  RegistrationMode?: string;
  ProxyEnabled?: boolean;
  Registered?: boolean;
  SipContact?: string;
  Status?: string | { state?: string };
  Latency?:
    | number
    | {
        LatencyMilliseconds?: number | string;
        LastModified?: string;
        UserAgent?: string;
      }
    | null;
  RegisterState?: {
    Event?: string;
    LastModified?: string;
    UserAgent?: string;
    Expires?: string;
  } | null;
  Settings_json?: SiperbDeviceProvisioningSettings | null;
  [key: string]: unknown;
}

export interface SiperbDeviceProvisioningSettings {
  SipWssServer?: string;
  SipWebsocketPort?: number | string;
  SipServerPath?: string;
  SipUsername?: string;
  SipPassword?: string;
  SipDomain?: string;
  SipContact?: string;
  SipJwt?: string;
  RegistrationMode?: string;
  profileName?: string;
  IceStunServerJson?: string;
  SipIceStunServerJson?: string;
  [key: string]: unknown;
}

export interface SafeSiperbDeviceSummary {
  deviceTokenMasked: string;
  platform: string;
  description: string;
  registrationMode: string | null;
  proxyEnabled: boolean | null;
  registered: boolean | null;
  latencyMs: number | null;
}

export interface SiperbConnectionRaw {
  Id?: string;
  ConnectionId?: string;
  Name?: string;
  Type?: string;
  DialPattern?: string;
  Weight?: number | string;
  Enabled?: boolean;
  Disabled?: boolean;
  Status?: string | { state?: string };
  RegistrationState?: string;
  RegisterBindingSBC?: string;
  Sbc?: string;
  SbcServer?: {
    Host?: string;
    LiveIp?: string;
    LocalIp?: string;
    DataSrcId?: string;
  } | null;
  Registration?: {
    registrar_address?: string;
    registrar_port?: number | string;
    transport_type?: string;
    transport_port?: number | string;
    binding_uri_host?: string;
    registrar?: string;
    proxy?: string;
    [key: string]: unknown;
  } | null;
  Latency?: unknown;
  [key: string]: unknown;
}

export interface SafeSiperbConnectionSummary {
  id: string;
  name: string;
  type: string;
  dialPattern: string | null;
  weight: number | null;
  enabled: boolean;
  registrationServer: string | null;
  registrationPort: number | null;
  transport: string | null;
  sbcHost: string | null;
  statusLabel: string;
  registered: boolean | null;
}

export interface ProvisionedSiperbBrowserSession {
  userId: string;
  sessionToken: string;
  deviceToken: string;
  profileName: string | null;
  registrationMode: string;
  wssUrl: string;
  sipDomain: string;
  sipUsername: string;
  sipPassword: string;
  sipContact: string;
  sipJwt: string | null;
  extraHeaders: string[];
  iceServers: RTCIceServer[];
}

export interface SafeSiperbDiagnosticsReport {
  configured: boolean;
  patConfigured: boolean;
  deviceTokenConfigured: boolean;
  preferredConnectionName: string;
  apiReachable: boolean;
  apiError: string | null;
  userIdMasked: string | null;
  totalDevices: number;
  scriptDevicesCount: number;
  selectedScriptDevice: SafeSiperbDeviceSummary | null;
  scriptDeviceRegisterLogCount: number | null;
  scriptDeviceLastRegisterEvent: string | null;
  connectionsCount: number;
  targetConnection: SafeSiperbConnectionSummary | null;
  wssUrlMasked: string | null;
  sipContactPresent: boolean;
  hasSipJwt: boolean;
}
