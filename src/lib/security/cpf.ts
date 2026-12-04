export const cpfDigits = (value:string) => value.replace(/\D/g,'');
export function validCpf(value:string):boolean {
 const cpf=cpfDigits(value);
 if(cpf.length!==11||/^(\d)\1{10}$/.test(cpf))return false;
 for(const n of [9,10]){let sum=0;for(let i=0;i<n;i++)sum+=Number(cpf[i])*(n+1-i);const check=(sum*10)%11;if((check===10?0:check)!==Number(cpf[n]))return false;}
 return true;
}
export const maskCpf=(value:string)=>'***.***.***-'+cpfDigits(value).slice(-2);
