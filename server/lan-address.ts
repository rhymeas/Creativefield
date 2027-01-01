/** Which of this computer's addresses a phone on the same network can reach (Use on my phone, Upload from phone).
 *  The adapter that holds the default route wins; without one, the first adapter that is not virtual. VPN and tunnel
 *  adapters are never offered. The network is described (subnet, router, the router's hardware address) so that the
 *  phone door can tell the home network from the next one. A network whose router cannot be read is never "home". */
import { execFile } from "node:child_process";
import { createSocket } from "node:dgram";
import { readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import path from "node:path";

export type Route = { gateway: string; /** The adapter: its name, or on Windows its own address. */ via: string; metric: number };
export type Network = { address: string; subnet: string; gateway?: string; mac?: string };
type Interfaces = ReturnType<typeof networkInterfaces>;

const PRIVATE = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/;
const TUNNEL = /tailscale|zerotier|wireguard|nordlynx|hamachi|vpn|\b(tun|tap)\b|^(tun|tap|utun|ppp|wg|ipsec)\d*$/i;
/* Skipped only without a default route: Hyper-V's external switch ("vEthernet") is the home network where it is used. */
const VIRTUAL = /vethernet|wsl|hyper-?v|virtualbox|vmware|vmnet|docker|^(br-|veth|virbr|bridge\d)/i;

const ipv4 = (value: string) => value.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);
const dotted = (value: number) => [24, 16, 8, 0].map(shift => (value >>> shift) & 255).join(".");

export function pickNetwork(interfaces: Interfaces, routes: Route[] = []): Network | undefined {
  const usable = Object.entries(interfaces).flatMap(([name, entries]) => (entries ?? []).map(entry => ({ ...entry, name })))
    .filter(entry => entry.family === "IPv4" && !entry.internal && PRIVATE.test(entry.address) && !TUNNEL.test(entry.name));
  let found = usable.find(entry => !VIRTUAL.test(entry.name)), gateway: string | undefined;
  for (const route of [...routes].sort((a, b) => a.metric - b.metric)) {
    const routed = usable.find(entry => entry.name === route.via || entry.address === route.via);
    if (routed) { found = routed; gateway = route.gateway; break; }
  }
  if (!found) return undefined;
  const mask = found.netmask ? ipv4(found.netmask) : ipv4("255.255.255.0");
  const bits = mask.toString(2).replaceAll("0", "").length;
  return { address: found.address, subnet: `${dotted((ipv4(found.address) & mask) >>> 0)}/${bits}`, ...(gateway ? { gateway } : {}) };
}
export const lanAddress = (interfaces: Interfaces = networkInterfaces()) => pickNetwork(interfaces)?.address;

/** Only a network whose router and router hardware address were read can be told from another with the same numbers. */
export const recognised = (network: Omit<Network, "address">) => !!network.gateway && !!network.mac;
/** The same network as the one noted: both were read in full, and they agree. */
export function sameNetwork(noted: Omit<Network, "address">, now: Network): boolean {
  return recognised(noted) && noted.subnet === now.subnet && noted.gateway === now.gateway && noted.mac === now.mac;
}

/* The default routes, from what each system ships with. Only numbers are read: the words are translated. */
export function windowsRoutes(text: string): Route[] {
  return [...text.matchAll(/^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+(?:\.\d+){3})\s+(\d+(?:\.\d+){3})\s+(\d+)\s*$/gm)]
    .map(([, gateway, via, metric]) => ({ gateway, via, metric: Number(metric) }));
}
export function linuxRoutes(table: string): Route[] {
  return table.split("\n").map(line => line.trim().split(/\s+/)).filter(row => row[1] === "00000000" && row[7] === "00000000")
    .map(row => ({ via: row[0], gateway: dotted(parseInt(row[2], 16)).split(".").reverse().join("."), metric: Number(row[6]) }));
}
export function macRoutes(text: string): Route[] {
  return [...text.matchAll(/^default\s+(\d+(?:\.\d+){3})\s+\S+\s+(?:\d+\s+\d+\s+)?([a-z]+\d+)/gm)]
    .map(([, gateway, via], metric) => ({ gateway, via, metric }));
}

const run = (command: string, args: string[]) => new Promise<string>(done =>
  execFile(command, args, { windowsHide: true, timeout: 3_000 }, (error, out) => done(error ? "" : String(out))));
const system32 = (name: string) => path.join(process.env.SystemRoot ?? process.env.windir ?? path.join(process.env.SystemDrive ?? "", path.sep, "Windows"), "System32", name);
const read = (file: string) => readFile(file, "utf8").catch(() => "");

async function defaultRoutes(): Promise<Route[]> {
  if (process.platform === "win32") return windowsRoutes(await run(system32("route.exe"), ["print", "-4", "0.0.0.0"]));
  if (process.platform === "darwin") return macRoutes(await run("/usr/sbin/netstat", ["-rn", "-f", "inet"]));
  return linuxRoutes(await read("/proc/net/route"));
}
async function hardwareAddress(gateway: string): Promise<string | undefined> {
  const text = process.platform === "win32" ? await run(system32("arp.exe"), ["-a", gateway])
    : process.platform === "darwin" ? await run("/usr/sbin/arp", ["-n", gateway])
      : (await read("/proc/net/arp")).split("\n").filter(line => line.startsWith(`${gateway} `)).join("\n");
  const found = /\b([0-9a-f]{1,2}(?:[:-][0-9a-f]{1,2}){5})\b/i.exec(text)?.[1];
  const mac = found?.split(/[:-]/).map(part => part.padStart(2, "0").toLowerCase()).join(":");
  return mac === "00:00:00:00:00:00" ? undefined : mac;
}

/* One empty datagram to the router's discard port: the system has to learn its hardware address to send it. */
const ANSWER_MS = 200;
export const reach = (gateway: string, open = () => createSocket("udp4")) => new Promise<void>(done => {
  const socket = open();
  let ended = false, wait: ReturnType<typeof setTimeout> | undefined;
  const end = () => {
    if (ended) return;
    ended = true; clearTimeout(wait); socket.close(); done();
  };
  /* A refusal from the router still means it was reached; unhandled, it would stop the server. */
  socket.on("error", end);
  socket.send(new Uint8Array(1), 9, gateway, error => { if (error) end(); else if (!ended) wait = setTimeout(end, ANSWER_MS); });
});
/** Asked after the router was contacted: right after joining a network the system has not met it yet. */
export async function routerAddress(gateway: string, read = hardwareAddress, contact = reach): Promise<string | undefined> {
  await contact(gateway);
  return read(gateway);
}

/* The settings screen asks every two seconds while a code shows: the system is asked at most every five. */
let last: { at: number; network: Promise<Network | undefined> } | undefined;
export function lanNetwork(): Promise<Network | undefined> {
  if (!last || Date.now() - last.at > 5_000) last = { at: Date.now(), network: (async () => {
    const network = pickNetwork(networkInterfaces(), await defaultRoutes());
    const mac = network?.gateway ? await routerAddress(network.gateway) : undefined;
    return network && { ...network, ...(mac ? { mac } : {}) };
  })() };
  return last.network;
}
