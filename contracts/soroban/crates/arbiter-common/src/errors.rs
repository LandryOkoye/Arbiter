use soroban_sdk::contracterror;

/// Shared numeric error codes mirrored by `@arbiter/types` `ArbiterErrorCode`.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum ArbiterError {
    Paused = 1001,
    RateLimitExceeded = 1002,
    Unauthorized = 1003,
    InvalidStateTransition = 1004,
    IntentNotFound = 1005,
    IntentExpired = 1006,
    IntentNotTimedOut = 1007,
    ReplayDetected = 1008,
    InsufficientBalance = 1009,
    SlippageExceeded = 1010,
    ExposureCapExceeded = 1011,
    PegDriftExceeded = 1012,
    VenueNotApproved = 1013,
    IssuerNotApproved = 1014,
    HitlApprovalRequired = 1015,
    ComplianceBlocked = 1016,
    DecimalOverflow = 1017,
    InvalidProof = 1018,
    StaleOracleSnapshot = 1019,
    ChainNotSupported = 1020,
    AlreadyInitialized = 1021,
    NotInitialized = 1022,
    InvalidAmount = 1023,
    AuctionStillOpen = 1024,
    AuctionClosed = 1025,
    BenchmarkNotBeaten = 1026,
    DuplicateIntent = 1027,
    TokenNotRegistered = 1028,
    SolverNotRegistered = 1029,
    FillerNotAllowed = 1030,
    DestinationNotApproved = 1031,
    HitlTermsMismatch = 1032,
    HitlAlreadyUsed = 1033,
    HitlNotApproved = 1034,
}
