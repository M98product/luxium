/* Verblyx — Hyperliquid signing helpers (browser + node).
   Mirrors hyperliquid-python-sdk utils/signing.py: msgpack action hash, phantom agent (L1 actions),
   user-signed ApproveAgent typed data. Needs ethers v6 (global `ethers`). */
(function (root) {
  const ethersLib = root.ethers || (typeof require !== 'undefined' ? require('./ethers.umd.min.js') : null);
  const ZERO = '0x0000000000000000000000000000000000000000';

  /* --- minimal msgpack encoder, same choices as python msgpack.packb (use_bin_type) --- */
  function packb(value) {
    const out = [];
    const u8 = (b) => out.push(b & 0xff);
    const be = (n, bytes) => { for (let i = bytes - 1; i >= 0; i--) u8(Number((BigInt(n) >> BigInt(8 * i)) & 0xffn)); };
    const enc = (v) => {
      if (v === null || v === undefined) return u8(0xc0);
      if (v === true) return u8(0xc3);
      if (v === false) return u8(0xc2);
      if (typeof v === 'number' || typeof v === 'bigint') {
        if (typeof v === 'number' && !Number.isInteger(v)) throw new Error('floats are not allowed in actions: ' + v);
        const n = BigInt(v);
        if (n >= 0n) {
          if (n < 128n) return u8(Number(n));
          if (n < 256n) { u8(0xcc); return be(n, 1); }
          if (n < 65536n) { u8(0xcd); return be(n, 2); }
          if (n < 4294967296n) { u8(0xce); return be(n, 4); }
          u8(0xcf); return be(n, 8);
        }
        if (n >= -32n) return u8(Number(n) & 0xff);
        if (n >= -128n) { u8(0xd0); return be(n & 0xffn, 1); }
        if (n >= -32768n) { u8(0xd1); return be(n & 0xffffn, 2); }
        if (n >= -2147483648n) { u8(0xd2); return be(n & 0xffffffffn, 4); }
        u8(0xd3); return be(n & 0xffffffffffffffffn, 8);
      }
      if (typeof v === 'string') {
        const b = new TextEncoder().encode(v), L = b.length;
        if (L < 32) u8(0xa0 | L); else if (L < 256) { u8(0xd9); be(L, 1); } else if (L < 65536) { u8(0xda); be(L, 2); } else { u8(0xdb); be(L, 4); }
        b.forEach(u8); return;
      }
      if (Array.isArray(v)) {
        const L = v.length;
        if (L < 16) u8(0x90 | L); else if (L < 65536) { u8(0xdc); be(L, 2); } else { u8(0xdd); be(L, 4); }
        v.forEach(enc); return;
      }
      if (typeof v === 'object') {
        const keys = Object.keys(v).filter((k) => v[k] !== undefined), L = keys.length;
        if (L < 16) u8(0x80 | L); else if (L < 65536) { u8(0xde); be(L, 2); } else { u8(0xdf); be(L, 4); }
        keys.forEach((k) => { enc(k); enc(v[k]); }); return;
      }
      throw new Error('cannot pack ' + typeof v);
    };
    enc(value);
    return new Uint8Array(out);
  }

  /* --- number formatting (float_to_wire + SDK price/size rounding) --- */
  function floatToWire(x) {
    let s = Number(x).toFixed(8);
    if (Math.abs(parseFloat(s) - x) >= 1e-12) throw new Error('float_to_wire causes rounding: ' + x);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s === '-0' || s === '') s = '0';
    return s;
  }
  const roundTo = (x, d) => { const f = 10 ** d; return Math.round(x * f) / f; };
  /** perp price: 5 significant figures, max (6 - szDecimals) decimals */
  function roundPx(px, szDecimals) { return roundTo(parseFloat(Number(px).toPrecision(5)), Math.max(0, 6 - szDecimals)); }
  /** size: floor to szDecimals */
  function roundSz(sz, szDecimals) { const f = 10 ** szDecimals; return Math.floor(sz * f + 1e-9) / f; }
  function slippagePx(px, isBuy, slippage, szDecimals) { return roundPx(px * (isBuy ? 1 + slippage : 1 - slippage), szDecimals); }

  /* --- wire builders (key order matters for the hash) --- */
  function orderWire({ asset, isBuy, px, sz, reduceOnly, type }) {
    let t;
    if (type.limit) t = { limit: { tif: type.limit.tif } };
    else t = { trigger: { isMarket: type.trigger.isMarket, triggerPx: floatToWire(type.trigger.triggerPx), tpsl: type.trigger.tpsl } };
    return { a: asset, b: isBuy, p: floatToWire(px), s: floatToWire(sz), r: reduceOnly, t };
  }
  const orderAction = (wires, grouping = 'na', builder = null) => {
    const act = { type: 'order', orders: wires, grouping };
    if (builder) act.builder = { b: builder.b.toLowerCase(), f: builder.f };
    return act;
  };
  const leverageAction = (asset, leverage, isCross) => ({ type: 'updateLeverage', asset, isCross, leverage });

  /* --- L1 action signing (agent key) --- */
  function actionHash(action, nonce, vaultAddress = null, expiresAfter = null) {
    const parts = [packb(action), beBytes(nonce, 8)];
    if (vaultAddress == null) parts.push(new Uint8Array([0]));
    else { parts.push(new Uint8Array([1])); parts.push(ethersLib.getBytes(vaultAddress)); }
    if (expiresAfter != null) { parts.push(new Uint8Array([0])); parts.push(beBytes(expiresAfter, 8)); }
    return ethersLib.keccak256(ethersLib.concat(parts));
  }
  function beBytes(n, len) { const b = new Uint8Array(len); let v = BigInt(n); for (let i = len - 1; i >= 0; i--) { b[i] = Number(v & 0xffn); v >>= 8n; } return b; }
  const L1_DOMAIN = { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: ZERO };
  const AGENT_TYPES = { Agent: [{ name: 'source', type: 'string' }, { name: 'connectionId', type: 'bytes32' }] };
  function splitSig(sig) { const s = ethersLib.Signature.from(sig); return { r: s.r, s: s.s, v: s.v }; }
  async function signL1Action(wallet, action, nonce, isMainnet = true, vaultAddress = null, expiresAfter = null) {
    const connectionId = actionHash(action, nonce, vaultAddress, expiresAfter);
    const sig = await wallet.signTypedData(L1_DOMAIN, AGENT_TYPES, { source: isMainnet ? 'a' : 'b', connectionId });
    return splitSig(sig);
  }

  /* --- ApproveAgent (user-signed, through the browser wallet) --- */
  const APPROVE_TYPES = [
    { name: 'hyperliquidChain', type: 'string' }, { name: 'agentAddress', type: 'address' },
    { name: 'agentName', type: 'string' }, { name: 'nonce', type: 'uint64' },
  ];
  function approveAgentPayload({ agentAddress, agentName, nonce, chainIdHex, isMainnet = true }) {
    const action = { type: 'approveAgent', agentAddress, agentName, nonce, signatureChainId: chainIdHex, hyperliquidChain: isMainnet ? 'Mainnet' : 'Testnet' };
    const typed = {
      domain: { name: 'HyperliquidSignTransaction', version: '1', chainId: parseInt(chainIdHex, 16), verifyingContract: ZERO },
      types: {
        EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
        'HyperliquidTransaction:ApproveAgent': APPROVE_TYPES,
      },
      primaryType: 'HyperliquidTransaction:ApproveAgent',
      message: { hyperliquidChain: action.hyperliquidChain, agentAddress, agentName, nonce },
    };
    return { action, typed };
  }

  /* --- generic user-signed actions (signed by the main wallet) --- */
  const DOMAIN_TYPES = [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }];
  function userSigned(primaryType, fields, action, chainIdHex, isMainnet = true) {
    action.signatureChainId = chainIdHex;
    action.hyperliquidChain = isMainnet ? 'Mainnet' : 'Testnet';
    const message = {}; fields.forEach((f) => { message[f.name] = action[f.name]; });
    return { action, typed: { domain: { name: 'HyperliquidSignTransaction', version: '1', chainId: parseInt(chainIdHex, 16), verifyingContract: ZERO },
      types: { EIP712Domain: DOMAIN_TYPES, [primaryType]: fields }, primaryType, message } };
  }
  const BUILDER_TYPES = [{ name: 'hyperliquidChain', type: 'string' }, { name: 'maxFeeRate', type: 'string' }, { name: 'builder', type: 'address' }, { name: 'nonce', type: 'uint64' }];
  const USD_SEND_TYPES = [{ name: 'hyperliquidChain', type: 'string' }, { name: 'destination', type: 'string' }, { name: 'amount', type: 'string' }, { name: 'time', type: 'uint64' }];
  /** one-time approval so orders can carry a builder fee (perps max 0.1%) */
  function approveBuilderFeePayload({ builder, maxFeeRate, nonce, chainIdHex, isMainnet = true }) {
    return userSigned('HyperliquidTransaction:ApproveBuilderFee', BUILDER_TYPES, { maxFeeRate, builder, nonce, type: 'approveBuilderFee' }, chainIdHex, isMainnet);
  }
  /** USDC transfer from the user's perps balance to another Hyperliquid address */
  function usdSendPayload({ destination, amount, time, chainIdHex, isMainnet = true }) {
    return userSigned('HyperliquidTransaction:UsdSend', USD_SEND_TYPES, { destination, amount: String(amount), time, type: 'usdSend' }, chainIdHex, isMainnet);
  }

  const api = { approveBuilderFeePayload, usdSendPayload, packb, floatToWire, roundPx, roundSz, slippagePx, orderWire, orderAction, leverageAction, actionHash, signL1Action, approveAgentPayload, splitSig, APPROVE_TYPES };
  root.HLSign = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
