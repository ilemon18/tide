import { semanticLocations, type NavigationRequest } from './semanticNavigation'

self.onmessage = ({ data }: MessageEvent<NavigationRequest>) => {
  self.postMessage(semanticLocations(data))
}
