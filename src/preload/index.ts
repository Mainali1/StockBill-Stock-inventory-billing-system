import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { ChannelName, IpcChannels } from "@shared/ipc";
import type { ApiResult } from "@shared/ipc/common";
import type { SyncEventDto } from "@shared/ipc/sync";

export interface StockBillApi {
  invoke<C extends ChannelName>(
    channel: C,
    payload: IpcChannels[C]["in"],
  ): Promise<ApiResult<IpcChannels[C]["out"]>>;
  onSyncEvent?: (listener: (event: SyncEventDto) => void) => () => void;
}

const api: StockBillApi = {
  invoke<C extends ChannelName>(channel: C, payload: IpcChannels[C]["in"]) {
    return ipcRenderer.invoke(channel, payload) as Promise<ApiResult<IpcChannels[C]["out"]>>;
  },
  onSyncEvent(listener: (event: SyncEventDto) => void): () => void {
    const wrapped = (_ipcEvent: IpcRendererEvent, event: SyncEventDto): void => {
      listener(event);
    };
    ipcRenderer.on("sync:event", wrapped);
    return () => {
      ipcRenderer.removeListener("sync:event", wrapped);
    };
  },
};

contextBridge.exposeInMainWorld("api", api);
