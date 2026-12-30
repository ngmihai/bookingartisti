import type { counties } from "../regions";
import { normalizeCity } from "./booking/cities";

// The catalogue stores free-text base cities. Match known bases only, never
// substitute the county seat for the client's actual event locality.
const bases: Record<(typeof counties)[number], string[]> = {
  Alba: ["Alba Iulia", "Sebeș", "Aiud", "Blaj"],
  Arad: ["Arad"],
  Argeș: ["Pitești", "Curtea de Argeș", "Mioveni"],
  Bacău: ["Bacău", "Onești", "Moinești"],
  Bihor: ["Oradea", "Salonta", "Beiuș"],
  "Bistrița-Năsăud": ["Bistrița", "Năsăud"],
  Botoșani: ["Botoșani", "Dorohoi"],
  Brașov: ["Brașov", "Făgăraș", "Săcele", "Râșnov", "Predeal"],
  Brăila: ["Brăila"],
  București: ["București"],
  Buzău: ["Buzău", "Râmnicu Sărat"],
  "Caraș-Severin": ["Reșița", "Caransebeș"],
  Călărași: ["Călărași", "Oltenița"],
  Cluj: ["Cluj-Napoca", "Turda", "Dej", "Câmpia Turzii", "Gherla", "Huedin"],
  Constanța: ["Constanța", "Mangalia", "Medgidia", "Năvodari", "Mamaia"],
  Covasna: ["Sfântu Gheorghe", "Târgu Secuiesc"],
  Dâmbovița: ["Târgoviște", "Moreni"],
  Dolj: ["Craiova", "Băilești", "Calafat"],
  Galați: ["Galați", "Tecuci"],
  Giurgiu: ["Giurgiu"],
  Gorj: ["Târgu Jiu", "Motru"],
  Harghita: ["Miercurea Ciuc", "Odorheiu Secuiesc", "Gheorgheni"],
  Hunedoara: ["Deva", "Hunedoara", "Petroșani", "Orăștie"],
  Ialomița: ["Slobozia", "Urziceni", "Fetești"],
  Iași: ["Iași", "Pașcani"],
  Ilfov: ["Buftea", "Voluntari", "Otopeni", "Bragadiru", "Popești-Leordeni", "Pantelimon"],
  Maramureș: ["Baia Mare", "Sighetu Marmației", "Borșa"],
  Mehedinți: ["Drobeta-Turnu Severin", "Orșova"],
  Mureș: ["Târgu Mureș", "Sighișoara", "Reghin", "Târnăveni"],
  Neamț: ["Piatra Neamț", "Roman", "Târgu Neamț"],
  Olt: ["Slatina", "Caracal"],
  Prahova: ["Ploiești", "Câmpina", "Sinaia", "Bușteni"],
  Sălaj: ["Zalău", "Șimleu Silvaniei"],
  "Satu Mare": ["Satu Mare", "Carei"],
  Sibiu: ["Sibiu", "Mediaș"],
  Suceava: ["Suceava", "Fălticeni", "Rădăuți", "Vatra Dornei"],
  Teleorman: ["Alexandria", "Roșiorii de Vede", "Turnu Măgurele"],
  Timiș: ["Timișoara", "Lugoj"],
  Tulcea: ["Tulcea"],
  Vâlcea: ["Râmnicu Vâlcea", "Drăgășani"],
  Vaslui: ["Vaslui", "Bârlad", "Huși"],
  Vrancea: ["Focșani", "Adjud"],
};

const countyByCity = new Map(
  Object.entries(bases).flatMap(([county, cities]) =>
    cities.map((city) => [normalizeCity(city), county] as const),
  ),
);

export function artistCounty(baseCity: string) {
  return countyByCity.get(normalizeCity(baseCity));
}
