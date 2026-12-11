// sam3serve: a warm sam3.cpp process for word queries. One command per stdin line, one "@@{json}" line back.
//   encode <picture path>                -> @@{"ok":true,"width":W,"height":H,"ms":T}
//   text <threshold> <out dir> <words..> -> @@{"ok":true,"ms":T,"found":[{"score":S,"box":[x0,y0,x1,y1],"mask":"<dir>/<k>.png"}]}
//   quit
#include "sam3.h"
#include <chrono>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>
static double now(){return std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();}
static std::string esc(const std::string&s){std::string o;for(char c:s){if(c=='"'||c=='\\')o+='\\';o+=c;}return o;}
int main(int argc,char**argv){
  if(argc<2){std::fprintf(stderr,"usage: sam3serve <model.ggml>\n");return 1;}
  sam3_params p;p.model_path=argv[1];p.use_gpu=true;p.n_threads=8;
  auto model=sam3_load_model(p);if(!model){std::printf("@@{\"ok\":false,\"error\":\"model\"}\n");std::fflush(stdout);return 2;}
  auto state=sam3_create_state(*model,p);
  std::printf("@@{\"ok\":true,\"ready\":true}\n");std::fflush(stdout);
  bool encoded=false;std::string line;
  while(std::getline(std::cin,line)){
    std::istringstream in(line);std::string cmd;in>>cmd;
    if(cmd=="quit")break;
    if(cmd=="encode"){
      std::string path;std::getline(in>>std::ws,path);double t=now();
      auto img=sam3_load_image(path);
      if(!img.width){std::printf("@@{\"ok\":false,\"error\":\"picture\"}\n");std::fflush(stdout);continue;}
      encoded=sam3_encode_image(*state,*model,img);
      std::printf("@@{\"ok\":%s,\"width\":%d,\"height\":%d,\"ms\":%.0f}\n",encoded?"true":"false",img.width,img.height,now()-t);std::fflush(stdout);continue;
    }
    if(cmd=="text"){
      float threshold=0.5f;std::string dir,words;in>>threshold>>dir;std::getline(in>>std::ws,words);
      if(!encoded){std::printf("@@{\"ok\":false,\"error\":\"no picture\"}\n");std::fflush(stdout);continue;}
      double t=now();sam3_pcs_params q;q.text_prompt=words;q.score_threshold=threshold;
      auto r=sam3_segment_pcs(*state,*model,q);
      std::string out="[";
      for(size_t k=0;k<r.detections.size();k++){
        auto&d=r.detections[k];std::string file=dir+"/"+std::to_string(k)+".png";sam3_save_mask(d.mask,file);
        char buf[256];std::snprintf(buf,sizeof buf,"%s{\"score\":%.3f,\"box\":[%.1f,%.1f,%.1f,%.1f],\"mask\":\"",k?",":"",d.score,d.box.x0,d.box.y0,d.box.x1,d.box.y1);
        out+=buf;out+=esc(file)+"\"}";
      }
      out+="]";std::printf("@@{\"ok\":true,\"ms\":%.0f,\"found\":%s}\n",now()-t,out.c_str());std::fflush(stdout);continue;
    }
    std::printf("@@{\"ok\":false,\"error\":\"command\"}\n");std::fflush(stdout);
  }
  return 0;
}
